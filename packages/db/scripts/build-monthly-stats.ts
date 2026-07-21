import { createDbClient } from "../src/client";
import { rebuildMonthlyStats } from "../src/monthly-stats";

/**
 * Standalone rebuild of the time-dimensioned derived tables
 * (route_stats_monthly, flight_counts_daily, airline_stats_monthly), for when
 * `flights` is already seeded — the seed script runs this rebuild itself.
 */
const client = createDbClient({ request_timeout: 300_000 });

try {
  console.log("Rebuilding monthly derived tables from flights…");
  await rebuildMonthlyStats(client);
  console.log("route_stats_monthly, flight_counts_daily and airline_stats_monthly rebuilt.");
} finally {
  await client.close();
}
