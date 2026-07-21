import type { ClickHouseClient } from "@clickhouse/client";
import { publishViaStaging } from "./staging";

/**
 * Rebuilds `flight_tracks` from `flights` (STD-04): the slim day-ordered
 * replay table behind the FlightSwarm animation. One 66M-row pass after each
 * seed, staging + EXCHANGE so readers never see a half-built table.
 *
 * The WHERE mirrors what the animation can draw — see the rationale in
 * migrations/0014-flight-tracks.sql.
 */
export async function rebuildFlightTracks(
  client: ClickHouseClient,
): Promise<void> {
  await publishViaStaging(
    client,
    "flight_tracks",
    async (staging) => {
      await client.command({
        query: `
          INSERT INTO ${staging}
          SELECT
              toDate(day) AS day,
              toInt32(toUnixTimestamp(firstseen) - toUnixTimestamp(day)) AS t0,
              toInt32(toUnixTimestamp(lastseen)  - toUnixTimestamp(day)) AS t1,
              toFloat32(round(longitude_1, 2)) AS o_lon,
              toFloat32(round(latitude_1,  2)) AS o_lat,
              toFloat32(round(longitude_2, 2)) AS d_lon,
              toFloat32(round(latitude_2,  2)) AS d_lat
          FROM flights
          WHERE (longitude_1 != 0 OR latitude_1 != 0)
            AND (longitude_2 != 0 OR latitude_2 != 0)
            AND lastseen > firstseen
            AND (toUnixTimestamp(lastseen) - toUnixTimestamp(firstseen))
                BETWEEN 900 AND 72000
        `,
        clickhouse_settings: {
          wait_end_of_query: 1,
          // Keep the connection alive if the 66M-row pass ever outgrows a
          // load balancer's idle timeout.
          send_progress_in_http_headers: 1,
          http_headers_progress_interval_ms: "20000",
        },
      });
    },
    { dropStagingAfter: true },
  );
}
