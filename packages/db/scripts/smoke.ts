import { closeClickHouse, clickhouse } from "../src/client";
import { appliedMigrations, listMigrationFiles } from "../src/migrations-io";
import { queryLivePlanes } from "../src/queries/live-planes";
import { queryTopRoutes } from "../src/queries/top-routes";
import { EXPECTED_FLIGHT_ROWS } from "../src/zenodo";

/**
 * End-to-end smoke against ClickHouse Cloud. Not a demo: every invariant is
 * checked, and the script exits non-zero if any of them is broken (audit
 * DB-08). Requires migrate + seed:flights to have run.
 *
 * `states` may legitimately be empty (the live ingestion chain only runs
 * while the Trigger.dev job is up), so its count is reported, not asserted.
 */

const failures: string[] = [];

function check(ok: boolean, label: string, detail: string): void {
  console.log(`${ok ? "✔" : "✖"} ${label}: ${detail}`);
  if (!ok) failures.push(`${label}: ${detail}`);
}

try {
  const counts = await (
    await clickhouse().query({
      query: `
        SELECT
            (SELECT toUInt64(count()) FROM flights) AS flights,
            (SELECT toUInt64(count()) FROM states)  AS states
      `,
      format: "JSONEachRow",
    })
  ).json<{ flights: string; states: string }>();
  const flightRows = Number(counts[0]?.flights ?? 0);
  check(
    flightRows === EXPECTED_FLIGHT_ROWS,
    "flights seed",
    `${flightRows} rows (expected ${EXPECTED_FLIGHT_ROWS})`,
  );
  console.log(`· states: ${counts[0]?.states} rows (informational)`);

  const migrationFiles = await listMigrationFiles();
  const registered = new Set(await appliedMigrations(clickhouse()));
  const unregistered = migrationFiles.filter((name) => !registered.has(name));
  check(
    unregistered.length === 0,
    "migrations",
    unregistered.length === 0
      ? `${migrationFiles.length}/${migrationFiles.length} registered`
      : `not registered: ${unregistered.join(", ")}`,
  );

  const routes = await queryTopRoutes({ limit: 3 });
  check(routes.length > 0, "top routes", `${routes.length} rows`);
  const localRoutes = routes.filter(
    (route) => route.origin === route.destination,
  );
  check(
    localRoutes.length === 0,
    "local flights excluded",
    localRoutes.length === 0
      ? "no zero-length arcs in default query"
      : localRoutes.map((r) => `${r.origin} → ${r.destination}`).join(", "),
  );
  for (const route of routes) {
    console.log(
      `· ${route.origin} → ${route.destination}: ${route.flights} flights`,
    );
  }

  const planes = await queryLivePlanes({ sinceSeconds: 300 });
  console.log(`· airborne aircraft (last 5 min): ${planes.length} (informational)`);

  if (failures.length > 0) {
    console.error(`\nSmoke FAILED — ${failures.length} broken invariant(s).`);
    process.exitCode = 1;
  } else {
    console.log("\nSmoke passed.");
  }
} finally {
  await closeClickHouse();
}
