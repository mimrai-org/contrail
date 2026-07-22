import { clickhouse } from "../client";
import { denseSeries, monthRange } from "./month-series";
import { assertIntInRange } from "./validate";

export interface MonthlyRouteRow {
  origin: string;
  destination: string;
  o_lon: number;
  o_lat: number;
  d_lon: number;
  d_lat: number;
  /** Shared axis, "YYYY-MM", identical across every row of a response. */
  months: string[];
  /** Flight count per month, aligned with `months`; 0 = the route did not fly. */
  monthly: number[];
  total: number;
}

export interface RouteMonthsParams {
  /** How many of the busiest routes (by total volume) to include. In [1, 500]. */
  limit?: number;
}

/**
 * The route network with its time dimension intact: the busiest routes by
 * total volume, each carrying a dense month-by-month flight count. One
 * payload animates the whole COVID era client-side — the timeline Routemap
 * scrubs months without refetching.
 *
 * Served from route_stats_monthly joined with route_stats for coordinates
 * (STD-04); routes without drawable coordinates or with origin ==
 * destination are excluded for the same reasons as queryTopRoutes.
 */
export async function queryRouteMonths({
  limit = 300,
}: RouteMonthsParams = {}): Promise<MonthlyRouteRow[]> {
  assertIntInRange("limit", limit, 1, 500);

  // The span query (for the shared month axis) and the data query are
  // independent — the axis is applied client-side in the map below — so they
  // run concurrently instead of one after the other.
  const [spanSet, resultSet] = await Promise.all([
    clickhouse().query({
      query: `
        SELECT
            formatDateTime(min(month), '%Y-%m') AS first,
            formatDateTime(max(month), '%Y-%m') AS last
        FROM route_stats_monthly
      `,
      format: "JSONEachRow",
    }),
    clickhouse().query({
      query: `
        SELECT
            m.origin AS origin,
            m.destination AS destination,
            any(r.o_lon) AS o_lon,
            any(r.o_lat) AS o_lat,
            any(r.d_lon) AS d_lon,
            any(r.d_lat) AS d_lat,
            arraySort(x -> x.1,
              groupArray((formatDateTime(m.month, '%Y-%m'), m.flights))) AS series,
            toUInt32(sum(m.flights)) AS total
        FROM route_stats_monthly AS m
        INNER JOIN route_stats AS r
            ON r.origin = m.origin AND r.destination = m.destination
        WHERE r.o_lon IS NOT NULL AND r.o_lat IS NOT NULL
          AND r.d_lon IS NOT NULL AND r.d_lat IS NOT NULL
          AND m.origin != m.destination
        GROUP BY m.origin, m.destination
        ORDER BY total DESC
        LIMIT {limit: UInt32}
      `,
      format: "JSONEachRow",
      query_params: { limit },
    }),
  ]);

  const [span] = await spanSet.json<{ first: string; last: string }>();
  if (!span) return [];
  const months = monthRange(span.first, span.last);

  const raw = await resultSet.json<{
    origin: string;
    destination: string;
    o_lon: number;
    o_lat: number;
    d_lon: number;
    d_lat: number;
    series: [string, number][];
    total: number;
  }>();

  return raw.map(({ series, ...route }) => ({
    ...route,
    months,
    monthly: denseSeries(months, series),
  }));
}
