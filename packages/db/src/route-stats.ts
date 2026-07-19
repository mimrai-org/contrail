import type { ClickHouseClient } from "@clickhouse/client";
import { publishViaStaging } from "./staging";

/**
 * Rebuilds `route_stats` from `flights` (STD-04): one aggregation pass after
 * each seed instead of re-aggregating 66M rows on every queryTopRoutes call.
 * Built into a staging table and EXCHANGEd so readers never see a
 * half-built table; the staging copy is dropped afterwards (unlike the seed,
 * a stale stats table has no rollback value — just rebuild it).
 *
 * Coordinate semantics (STD-08): in the flightlist CSV a missing position
 * loses both coordinates of the pair, and input_format_null_as_default
 * turned those into 0. A (0,0) pair is open ocean — no airport — so pairs
 * at (0,0) are treated as absent: avgOrNullIf averages only real pairs and
 * yields NULL when a route has none.
 */
export async function rebuildRouteStats(
  client: ClickHouseClient,
): Promise<void> {
  await publishViaStaging(
    client,
    "route_stats",
    async (staging) => {
      await client.command({
        query: `
          INSERT INTO ${staging}
          SELECT
              origin,
              destination,
              avgOrNullIf(longitude_1, longitude_1 != 0 OR latitude_1 != 0) AS o_lon,
              avgOrNullIf(latitude_1,  longitude_1 != 0 OR latitude_1 != 0) AS o_lat,
              avgOrNullIf(longitude_2, longitude_2 != 0 OR latitude_2 != 0) AS d_lon,
              avgOrNullIf(latitude_2,  longitude_2 != 0 OR latitude_2 != 0) AS d_lat,
              toUInt32(count()) AS flights
          FROM flights
          WHERE origin != '' AND destination != ''
          GROUP BY origin, destination
        `,
        clickhouse_settings: {
          wait_end_of_query: 1,
          // Keep the connection alive if the 66M-row aggregation ever
          // outgrows a load balancer's idle timeout.
          send_progress_in_http_headers: 1,
          http_headers_progress_interval_ms: "20000",
        },
      });
    },
    { dropStagingAfter: true },
  );
}
