import type { ClickHouseClient } from "@clickhouse/client";
import { createDbClient } from "../src/client";
import { rebuildFlightTracks } from "../src/flight-tracks";
import { rebuildMonthlyStats } from "../src/monthly-stats";
import { rebuildRouteStats } from "../src/route-stats";
import { publishViaStaging } from "../src/staging";
import {
  EXPECTED_FLIGHT_ROWS,
  FLIGHTLIST_CSV_COLUMNS,
  ZENODO_RECORD_URL,
  flightlistUrl,
  parseZenodoRecord,
  selectFlightlistFiles,
  validateFlightlistManifest,
} from "../src/zenodo";

/**
 * 100% server-side seed: ClickHouse Cloud downloads each CSV from Zenodo with
 * the url() table function — nothing flows through this machine. 30 files,
 * 66,010,819 rows expected.
 *
 * The load fills `flights_staging` and only an EXCHANGE TABLES publishes it
 * (STD-03): `flights` is never truncated and never observable half-loaded.
 * On any failure the ledger is reported, the exit code is non-zero and the
 * previous dataset stays live. After a successful swap the previous dataset
 * remains in `flights_staging` as a rollback copy — drop it manually to
 * reclaim the space.
 *
 * Deliberately no per-file retry: an INSERT ... SELECT may have committed
 * blocks before failing, and retrying would duplicate rows in a MergeTree
 * without dedup. Rerunning the seed restarts from a fresh staging table.
 */

const CONCURRENCY = 3;
const MANIFEST_TIMEOUT_MS = 30_000;

const CSV_STRUCTURE = FLIGHTLIST_CSV_COLUMNS.map(
  (column) => `${column.name} ${column.type}`,
).join(", ");
const COLUMN_LIST = FLIGHTLIST_CSV_COLUMNS.map((column) => column.name).join(
  ", ",
);

const force = process.argv.includes("--force");
const client = createDbClient({ request_timeout: 600_000 });

async function countRows(
  dbClient: ClickHouseClient,
  table: string,
): Promise<number> {
  const result = await dbClient.query({
    query: `SELECT toUInt64(count()) AS n FROM ${table}`,
    format: "JSONEachRow",
  });
  return Number((await result.json<{ n: string }>())[0]?.n ?? 0);
}

async function loadFile(staging: string, name: string): Promise<void> {
  // The URL is interpolated because table-function arguments don't reliably
  // accept query_params; flightlistUrl whitelist-validates the name first
  // (see src/zenodo.ts and its injection test).
  const url = flightlistUrl(name);
  // Explicit 'gzip': the API URL ends in /content, without a .gz extension,
  // so ClickHouse cannot infer the compression from the path.
  await client.command({
    query: `
      INSERT INTO ${staging} (${COLUMN_LIST})
      SELECT * FROM url('${url}', 'CSVWithNames', '${CSV_STRUCTURE}', 'gzip')
    `,
    clickhouse_settings: {
      wait_end_of_query: 1,
      date_time_input_format: "best_effort",
      input_format_null_as_default: 1,
      send_progress_in_http_headers: 1,
      http_headers_progress_interval_ms: "20000",
    },
  });
  console.log(`  ✔ ${name}`);
}

async function fetchManifest(): Promise<string[]> {
  console.log(`Listing files from ${ZENODO_RECORD_URL}…`);
  const response = await fetch(ZENODO_RECORD_URL, {
    signal: AbortSignal.timeout(MANIFEST_TIMEOUT_MS),
  });
  if (!response.ok) {
    throw new Error(`Zenodo record request failed: HTTP ${response.status}`);
  }
  const names = selectFlightlistFiles(parseZenodoRecord(await response.json()));
  validateFlightlistManifest(names);
  return names;
}

/** Fills the staging table; throws (without exchanging) if any file fails or
 * the final count is off, reporting the per-file ledger first. */
async function loadIntoStaging(staging: string, names: string[]): Promise<void> {
  console.log(`${names.length} flightlist files. Loading (x${CONCURRENCY})…`);

  // Per-file ledger. Workers never reject: a failure is recorded, stops the
  // queue, and every in-flight insert is still awaited before we bail out —
  // no indeterminate shutdown while inserts are pending.
  const failures = new Map<string, Error>();
  let loaded = 0;
  const queue = [...names];
  await Promise.all(
    Array.from({ length: CONCURRENCY }, async () => {
      for (
        let name = queue.shift();
        name !== undefined && failures.size === 0;
        name = queue.shift()
      ) {
        try {
          await loadFile(staging, name);
          loaded += 1;
        } catch (error) {
          failures.set(
            name,
            error instanceof Error ? error : new Error(String(error)),
          );
        }
      }
    }),
  );

  if (failures.size > 0) {
    console.error(`Load failed — ${loaded}/${names.length} files loaded:`);
    for (const [name, error] of failures) {
      console.error(`  ✖ ${name}: ${error.message}`);
    }
    throw new Error(
      `${failures.size} file(s) failed — flights is untouched; rerun the seed to retry from scratch.`,
    );
  }

  const stagingCount = await countRows(client, staging);
  if (stagingCount !== EXPECTED_FLIGHT_ROWS) {
    throw new Error(
      `Staging count mismatch: expected ${EXPECTED_FLIGHT_ROWS} rows, found ${stagingCount} — flights is untouched; rerun the seed to retry.`,
    );
  }
}

async function main(): Promise<number> {
  const existing = await countRows(client, "flights");
  if (existing > 0 && !force) {
    console.error(
      `flights already holds ${existing} rows — aborting. Use --force to reload ` +
        "(non-destructive: the new dataset is staged and swapped in atomically).",
    );
    return 1;
  }

  // Fetch and validate the manifest BEFORE creating staging: a Zenodo outage
  // must never leave half-done work behind.
  const names = await fetchManifest();

  try {
    await publishViaStaging(client, "flights", (staging) =>
      loadIntoStaging(staging, names),
    );
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    return 1;
  }

  const finalCount = await countRows(client, "flights");
  if (finalCount !== EXPECTED_FLIGHT_ROWS) {
    console.error(
      `Post-swap count mismatch: expected ${EXPECTED_FLIGHT_ROWS} rows, found ${finalCount}.`,
    );
    return 1;
  }
  console.log(`Seed complete: ${finalCount} rows in flights.`);

  console.log("Rebuilding route_stats from the new dataset…");
  await rebuildRouteStats(client);
  console.log("route_stats rebuilt.");

  console.log("Rebuilding monthly derived tables from the new dataset…");
  await rebuildMonthlyStats(client);
  console.log("route_stats_monthly, flight_counts_daily and airline_stats_monthly rebuilt.");

  console.log("Rebuilding flight_tracks from the new dataset…");
  await rebuildFlightTracks(client);
  console.log("flight_tracks rebuilt.");

  console.log(
    "The previous dataset remains in flights_staging as a rollback copy — " +
      "run `DROP TABLE flights_staging` to reclaim the space.",
  );
  return 0;
}

try {
  process.exitCode = await main();
} finally {
  await client.close();
}
