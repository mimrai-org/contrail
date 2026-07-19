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
            (SELECT toUInt64(count()) FROM states)  AS states,
            (SELECT toUInt64(count()) FROM states_latest) AS states_latest,
            (SELECT toUInt64(count()) FROM route_stats)   AS route_stats
      `,
      format: "JSONEachRow",
    })
  ).json<{
    flights: string;
    states: string;
    states_latest: string;
    route_stats: string;
  }>();
  const flightRows = Number(counts[0]?.flights ?? 0);
  check(
    flightRows === EXPECTED_FLIGHT_ROWS,
    "flights seed",
    `${flightRows} rows (expected ${EXPECTED_FLIGHT_ROWS})`,
  );
  console.log(`· states: ${counts[0]?.states} rows (informational)`);
  console.log(
    `· states_latest: ${counts[0]?.states_latest} rows (informational)`,
  );
  check(
    Number(counts[0]?.route_stats ?? 0) > 0,
    "route_stats populated",
    `${counts[0]?.route_stats} routes (rebuild with build:route-stats after seeding)`,
  );

  // route_stats must be a lossless rollup of the seeded dataset (STD-04):
  // every flight with known origin+destination is counted exactly once.
  const rollup = await (
    await clickhouse().query({
      query: `
        SELECT
            (SELECT toUInt64(countIf(origin != '' AND destination != '')) FROM flights) AS raw,
            (SELECT toUInt64(sum(flights)) FROM route_stats) AS rolled
      `,
      format: "JSONEachRow",
    })
  ).json<{ raw: string; rolled: string }>();
  check(
    rollup[0]?.raw === rollup[0]?.rolled,
    "route_stats rollup",
    `raw ${rollup[0]?.raw} vs rollup ${rollup[0]?.rolled}`,
  );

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
  // STD-08: a (0,0) endpoint is the null_as_default artifact, never an
  // airport. Asserted over the WHOLE table (it is small): if the rebuild
  // ever regresses from avgOrNullIf to a plain avg(), all-(0,0) routes
  // materialize as exact (0,0) coordinates and this fires — a top-N check
  // could never see them.
  const zeroCoords = await (
    await clickhouse().query({
      query: `
        SELECT toUInt64(countIf(
            (o_lon = 0 AND o_lat = 0) OR (d_lon = 0 AND d_lat = 0)
        )) AS zeros
        FROM route_stats
      `,
      format: "JSONEachRow",
    })
  ).json<{ zeros: string }>();
  check(
    Number(zeroCoords[0]?.zeros ?? 0) === 0,
    "route coordinate quality",
    `${zeroCoords[0]?.zeros} route(s) with a (0,0) endpoint in route_stats`,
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
