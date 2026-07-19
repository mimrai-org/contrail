import { clickhouse } from "../client";
import { assertIntInRange } from "./validate";

export interface RouteRow {
  origin: string;
  destination: string;
  o_lon: number;
  o_lat: number;
  d_lon: number;
  d_lat: number;
  flights: number;
}

export interface TopRoutesParams {
  /** In [1, 1000]. */
  limit?: number;
  /**
   * Local flights (origin === destination — e.g. training circuits at KDVT)
   * would render as zero-length Arcs on the Routemap, so they are excluded
   * by default (audit DB-07). Opt in explicitly if they carry value.
   */
  includeLocalFlights?: boolean;
}

/**
 * Most flown routes, served from the `route_stats` derived table (STD-04):
 * `flights` is static after the seed, so the 66M-row aggregation runs once
 * at rebuild time (src/route-stats.ts), not per call. Routes whose airports
 * have no known coordinates (NULL in route_stats — missing positions in the
 * source CSV, STD-08) are excluded: they cannot be drawn as Arcs.
 */
export async function queryTopRoutes({
  limit = 300,
  includeLocalFlights = false,
}: TopRoutesParams = {}): Promise<RouteRow[]> {
  assertIntInRange("limit", limit, 1, 1000);
  const localFilter = includeLocalFlights ? "" : "AND origin != destination";
  const resultSet = await clickhouse().query({
    query: `
      SELECT
          origin,
          destination,
          o_lon,
          o_lat,
          d_lon,
          d_lat,
          flights
      FROM route_stats
      WHERE o_lon IS NOT NULL AND o_lat IS NOT NULL
        AND d_lon IS NOT NULL AND d_lat IS NOT NULL
        ${localFilter}
      ORDER BY flights DESC
      LIMIT {limit: UInt32}
    `,
    format: "JSONEachRow",
    query_params: { limit },
  });
  return resultSet.json<RouteRow>();
}
