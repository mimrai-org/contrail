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
 * Backs the agent's `summarizeRoutes` tool. The Routemap draws its arcs from
 * queryTopRoutes via the web read API — this returns only what the model needs
 * in order to talk about the network.
 */
export async function querySummarizeRoutes({
  top = 5,
  includeLocalFlights = false,
}: RoutesSummaryParams = {}): Promise<RoutesSummaryRow> {
  const localFilter = includeLocalFlights ? "" : "AND origin != destination";

  const totalsSet = await clickhouse().query({
    query: `
      SELECT
          toUInt32(uniqExact((origin, destination))) AS routes,
          toUInt32(count())                          AS flights
      FROM flights
      WHERE origin != '' AND destination != ''
        ${localFilter}
    `,
    format: "JSONEachRow",
  });

  const topSet = await clickhouse().query({
    query: `
      SELECT origin, destination, toUInt32(count()) AS flights
      FROM flights
      WHERE origin != '' AND destination != ''
        ${localFilter}
      GROUP BY origin, destination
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
