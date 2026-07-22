import { clickhouse } from "../client";

export interface RoutesSummaryRow {
  routes: number;
  flights: number;
  top: { origin: string; destination: string; flights: number }[];
}

export interface RoutesSummaryParams {
  /** How many of the busiest routes to name. Kept small — this goes to a model. */
  top?: number;
  /** See queryTopRoutes: zero-length local flights are excluded by default (audit DB-07). */
  includeLocalFlights?: boolean;
}

/**
 * Headline shape of the route network: how many distinct routes exist, how
 * many flights they carry, and the busiest handful by name.
 *
 * Served from the `route_stats` derived table (STD-04): one row per
 * (origin, destination) with a precomputed flight count, so both queries scan
 * ~1.6M tiny rows instead of aggregating the 66M-row `flights` table twice
 * per call. No empty-code filter here — the rebuild (src/route-stats.ts)
 * already excludes rows with an empty origin or destination.
 *
 * Backs the agent's `summarizeRoutes` tool. The Routemap draws its arcs from
 * queryTopRoutes via the web read API — this returns only what the model needs
 * in order to talk about the network.
 */
export async function querySummarizeRoutes({
  top = 5,
  includeLocalFlights = false,
}: RoutesSummaryParams = {}): Promise<RoutesSummaryRow> {
  const localFilter = includeLocalFlights ? "" : "WHERE origin != destination";

  // sum() widens UInt32 to UInt64, which JSONEachRow serializes as a quoted
  // string; the totals fit UInt32 comfortably, so cast back to keep numbers.
  const totalsSet = await clickhouse().query({
    query: `
      SELECT
          toUInt32(count())      AS routes,
          toUInt32(sum(flights)) AS flights
      FROM route_stats
      ${localFilter}
    `,
    format: "JSONEachRow",
  });

  const topSet = await clickhouse().query({
    query: `
      SELECT origin, destination, flights
      FROM route_stats
      ${localFilter}
      ORDER BY flights DESC
      LIMIT {top: UInt32}
    `,
    format: "JSONEachRow",
    query_params: { top },
  });

  const [totals] = await totalsSet.json<{ routes: number; flights: number }>();

  return {
    routes: totals?.routes ?? 0,
    flights: totals?.flights ?? 0,
    top: await topSet.json<{
      origin: string;
      destination: string;
      flights: number;
    }>(),
  };
}
