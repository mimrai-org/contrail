import { clickhouse } from "../client";
import { denseSeries, monthRange } from "./month-series";
import { assertIntInRange } from "./validate";

export interface AirlineMonthsRow {
  /** Three-letter ICAO callsign prefix, e.g. "SWA", "DAL", "RYR". */
  airline: string;
  /** Shared axis, "YYYY-MM", identical across every row of a response. */
  months: string[];
  /** Flight count per month, aligned with `months`. */
  monthly: number[];
  total: number;
}

export interface AirlineMonthsParams {
  /** How many of the busiest airlines to include. In [1, 8] — a line chart stops being readable past that. */
  top?: number;
}

/**
 * Month-by-month volume for the busiest airlines, served from
 * airline_stats_monthly (STD-04). Backs the AirlineTrends chart: who
 * collapsed hardest in 2020 and who climbed back.
 */
export async function queryAirlineMonths({
  top = 5,
}: AirlineMonthsParams = {}): Promise<AirlineMonthsRow[]> {
  assertIntInRange("top", top, 1, 8);

  // The span query (for the shared month axis) and the data query are
  // independent — the axis is applied client-side in the map below — so they
  // run concurrently instead of one after the other.
  const [spanSet, resultSet] = await Promise.all([
    clickhouse().query({
      query: `
        SELECT
            formatDateTime(min(month), '%Y-%m') AS first,
            formatDateTime(max(month), '%Y-%m') AS last
        FROM airline_stats_monthly
      `,
      format: "JSONEachRow",
    }),
    clickhouse().query({
      query: `
        SELECT
            airline,
            arraySort(x -> x.1,
              groupArray((formatDateTime(month, '%Y-%m'), flights))) AS series,
            toUInt32(sum(flights)) AS total
        FROM airline_stats_monthly
        GROUP BY airline
        ORDER BY total DESC
        LIMIT {top: UInt32}
      `,
      format: "JSONEachRow",
      query_params: { top },
    }),
  ]);

  const [span] = await spanSet.json<{ first: string; last: string }>();
  if (!span) return [];
  const months = monthRange(span.first, span.last);

  const raw = await resultSet.json<{
    airline: string;
    series: [string, number][];
    total: number;
  }>();

  return raw.map(({ series, ...airline }) => ({
    ...airline,
    months,
    monthly: denseSeries(months, series),
  }));
}
