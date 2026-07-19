import { createDbClient } from "../src/client";
import { rebuildRouteStats } from "../src/route-stats";

/** Rebuilds route_stats from the CURRENT flights table (STD-04). The seed
 * already does this after each load; this standalone entrypoint covers
 * populating the table for the first time (migration 0009 creates it empty)
 * or recovering from a failed rebuild without re-downloading the dataset. */
const client = createDbClient({ request_timeout: 600_000 });

try {
  console.log("Rebuilding route_stats from flights…");
  await rebuildRouteStats(client);
  console.log("route_stats rebuilt.");
} finally {
  await client.close();
}
