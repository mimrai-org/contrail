import { clickhouse } from "../client";
import { assertIntInRange } from "./validate";

/**
 * A route counts as dead when it flew at least this often in 2019 and then
 * not once in 2021-H1 (the dataset's final half-year). The floor separates
 * "a scheduled service was withdrawn" from one-off ferry and charter noise.
 * Shared with queryCovidImpact so the tool's count and the table's rows
 * describe the same population.
 */
export const DEAD_ROUTE_MIN_FLIGHTS_2019 = 100;

export interface DeadRouteRow {
  origin: string;
  destination: string;
  flights_2019: number;
  /** "YYYY-MM" of the last month the route flew at all. */
  last_flown: string;
}

export interface DeadRoutesParams {
  /** In [1, 100]. */
  limit?: number;
  /** 2019 volume floor. In [1, 10000]. */
  minFlights?: number;
}

/**
 * Routes the pandemic killed: healthy in 2019, zero flights in 2021-H1.
 * Served from route_stats_monthly (STD-04). The headline rows are stories in
 * themselves — every route into Berlin Tegel (EDDT) is here because the
 * airport itself closed for good in November 2020.
 */
export async function queryDeadRoutes({
  limit = 25,
  minFlights = DEAD_ROUTE_MIN_FLIGHTS_2019,
}: DeadRoutesParams = {}): Promise<DeadRouteRow[]> {
  assertIntInRange("limit", limit, 1, 100);
  assertIntInRange("minFlights", minFlights, 1, 10000);

  const resultSet = await clickhouse().query({
    query: `
      SELECT
          origin,
          destination,
          toUInt32(sumIf(flights, toYear(month) = 2019)) AS flights_2019,
          formatDateTime(max(month), '%Y-%m') AS last_flown
      FROM route_stats_monthly
      WHERE origin != destination
      GROUP BY origin, destination
      HAVING flights_2019 >= {minFlights: UInt32}
         AND sumIf(flights, month >= toDate('2021-01-01')) = 0
      ORDER BY flights_2019 DESC
      LIMIT {limit: UInt32}
    `,
    format: "JSONEachRow",
    query_params: { limit, minFlights },
  });
  return resultSet.json<DeadRouteRow>();
}
