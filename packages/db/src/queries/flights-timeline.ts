import { clickhouse } from "../client";
import { assertIntInRange } from "./validate";

export interface TimelinePointRow {
  /** "YYYY-MM-DD" at day granularity, "YYYY-MM" at month granularity. */
  date: string;
  flights: number;
}

export interface FlightsTimelineParams {
  granularity?: "day" | "month";
  /** Optional cap on points returned (from the start of the range). In [1, 2000]. */
  limit?: number;
}

/**
 * Flight volume over time, served from flight_counts_daily (STD-04) — the
 * COVID collapse curve. ~900 points at day granularity, 30 at month; small
 * enough that the chart animates and tooltips without pagination.
 */
export async function queryFlightsTimeline({
  granularity = "day",
  limit = 2000,
}: FlightsTimelineParams = {}): Promise<TimelinePointRow[]> {
  assertIntInRange("limit", limit, 1, 2000);

  const query =
    granularity === "month"
      ? `
        SELECT
            formatDateTime(toStartOfMonth(day), '%Y-%m') AS date,
            toUInt32(sum(flights)) AS flights
        FROM flight_counts_daily
        GROUP BY date
        ORDER BY date
        LIMIT {limit: UInt32}
      `
      : `
        SELECT toString(day) AS date, flights
        FROM flight_counts_daily
        ORDER BY day
        LIMIT {limit: UInt32}
      `;

  const resultSet = await clickhouse().query({
    query,
    format: "JSONEachRow",
    query_params: { limit },
  });
  return resultSet.json<TimelinePointRow>();
}
