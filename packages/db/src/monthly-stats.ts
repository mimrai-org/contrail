import type { ClickHouseClient } from "@clickhouse/client";
import { publishViaStaging } from "./staging";

/**
 * Rebuilds the time-dimensioned derived tables from `flights` (STD-04):
 * route_stats_monthly, flight_counts_daily and airline_stats_monthly. Same
 * lifecycle and rationale as rebuildRouteStats — one aggregation pass after
 * each seed instead of scanning 66M rows per request — and the same
 * staging + EXCHANGE publish so readers never see a half-built table.
 *
 * These three exist for one reason: the dataset brackets the COVID collapse
 * (2019-01 → 2021-06), and every COVID-era visual and tool needs monthly or
 * daily resolution that route_stats flattens away.
 */
export async function rebuildMonthlyStats(
  client: ClickHouseClient,
): Promise<void> {
  const settings = {
    wait_end_of_query: 1,
    // Keep the connection alive if a 66M-row aggregation ever outgrows a
    // load balancer's idle timeout.
    send_progress_in_http_headers: 1,
    http_headers_progress_interval_ms: "20000",
  } as const;

  await publishViaStaging(
    client,
    "route_stats_monthly",
    async (staging) => {
      await client.command({
        query: `
          INSERT INTO ${staging}
          SELECT
              toStartOfMonth(day) AS month,
              origin,
              destination,
              toUInt32(count()) AS flights
          FROM flights
          WHERE origin != '' AND destination != ''
          GROUP BY month, origin, destination
        `,
        clickhouse_settings: settings,
      });
    },
    { dropStagingAfter: true },
  );

  await publishViaStaging(
    client,
    "flight_counts_daily",
    async (staging) => {
      await client.command({
        query: `
          INSERT INTO ${staging}
          SELECT
              toDate(day) AS d,
              toUInt32(count()) AS flights
          FROM flights
          GROUP BY d
        `,
        clickhouse_settings: settings,
      });
    },
    { dropStagingAfter: true },
  );

  await publishViaStaging(
    client,
    "airline_stats_monthly",
    async (staging) => {
      await client.command({
        query: `
          INSERT INTO ${staging}
          SELECT
              toStartOfMonth(day) AS month,
              substring(callsign, 1, 3) AS airline,
              toUInt32(count()) AS flights
          FROM flights
          WHERE match(callsign, '^[A-Z]{3}[0-9]')
          GROUP BY month, airline
        `,
        clickhouse_settings: settings,
      });
    },
    { dropStagingAfter: true },
  );
}
