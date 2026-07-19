import type { ClickHouseClient } from "@clickhouse/client";
import { createDbClient } from "../src/client";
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
 * Deliberately no per-file retry: an INSERT ... SELECT may have committed
 * blocks before failing, and retrying would duplicate rows in a MergeTree
 * without dedup. On any failure the seed reports the per-file ledger and
 * exits non-zero; reloading = --force (TRUNCATE + full reload).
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

async function countFlights(dbClient: ClickHouseClient): Promise<number> {
  const result = await dbClient.query({
    query: "SELECT toUInt64(count()) AS n FROM flights",
    format: "JSONEachRow",
  });
  return Number((await result.json<{ n: string }>())[0]?.n ?? 0);
}

async function loadFile(name: string): Promise<void> {
  // The URL is interpolated because table-function arguments don't reliably
  // accept query_params; flightlistUrl whitelist-validates the name first
  // (see src/zenodo.ts and its injection test).
  const url = flightlistUrl(name);
  // Explicit 'gzip': the API URL ends in /content, without a .gz extension,
  // so ClickHouse cannot infer the compression from the path.
  await client.command({
    query: `
      INSERT INTO flights (${COLUMN_LIST})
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

async function main(): Promise<number> {
  const existing = await countFlights(client);
  if (existing > 0 && !force) {
    console.error(
      `flights already holds ${existing} rows — aborting. Use --force to truncate and reload.`,
    );
    return 1;
  }

  // Fetch and validate the manifest BEFORE any destructive step: a Zenodo
  // outage or a bad manifest must never leave flights truncated and empty.
  const names = await fetchManifest();

  if (existing > 0 && force) {
    console.log(`Truncating flights (${existing} rows)…`);
    await client.command({
      query: "TRUNCATE TABLE flights",
      clickhouse_settings: { wait_end_of_query: 1 },
    });
  }
  console.log(`${names.length} flightlist files. Loading (x${CONCURRENCY})…`);

  // Per-file ledger. Workers never reject: a failure is recorded, stops the
  // queue, and every in-flight insert is still awaited before the shared
  // client closes — no indeterminate shutdown while inserts are pending.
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
          await loadFile(name);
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
    console.error(`Seed failed — ${loaded}/${names.length} files loaded:`);
    for (const [name, error] of failures) {
      console.error(`  ✖ ${name}: ${error.message}`);
    }
    console.error(
      "flights may hold a partial load — rerun with --force to truncate and reload.",
    );
    return 1;
  }

  const finalCount = await countFlights(client);
  if (finalCount !== EXPECTED_FLIGHT_ROWS) {
    console.error(
      `Seed count mismatch: expected ${EXPECTED_FLIGHT_ROWS} rows, found ${finalCount} — rerun with --force to truncate and reload.`,
    );
    return 1;
  }
  console.log(`Seed complete: ${finalCount} rows in flights.`);
  return 0;
}

try {
  process.exitCode = await main();
} finally {
  await client.close();
}
