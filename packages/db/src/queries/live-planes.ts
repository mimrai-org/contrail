import { clickhouse } from "../client";
import {
  assertBoundingBox,
  assertIntInRange,
  type BoundingBoxParams,
} from "./validate";

export type { BoundingBoxParams };

export interface LivePlaneRow {
  icao24: string;
  callsign: string;
  origin_country: string;
  lon: number;
  lat: number;
  /** null = telemetry absent from the State Vector (it is not 0). */
  geo_altitude: number | null;
  velocity: number | null;
  heading: number | null;
  /** Epoch in UTC seconds of the State Vector. */
  ts: number;
}

export interface LivePlanesParams {
  bbox?: BoundingBoxParams;
  /** Lookback window, in [1, 3600] seconds. */
  sinceSeconds?: number;
}

/** Default lookback (STD-06): the degraded single-account cadence is 120 s
 * (ADR-0005) and a poll adds OAuth + fetch + parse + insert on top, so 120 s
 * does NOT guarantee a poll landed inside the window. 2× the degraded
 * cadence absorbs one full degraded interval plus poll latency. */
const DEFAULT_SINCE_SECONDS = 240;

/**
 * Last known State Vector of each airborne aircraft within the window.
 *
 * Reads `states_latest` (one row per aircraft kept by MV + ReplacingMergeTree,
 * STD-02) so the cost is O(#aircraft) no matter how much history `states`
 * accumulates; `states` keeps serving replay/trajectories. LIMIT 1 BY
 * deduplicates versions that background merges have not collapsed yet.
 *
 * The latest vector per aircraft is selected FIRST, and on_ground/bbox
 * filter that latest vector, not the whole window. Filtering before picking
 * the latest would resurrect an older airborne position for a plane that has
 * since landed or left the box (audit DB-04).
 */
export async function queryLivePlanes({
  bbox,
  sinceSeconds = DEFAULT_SINCE_SECONDS,
}: LivePlanesParams = {}): Promise<LivePlaneRow[]> {
  assertIntInRange("sinceSeconds", sinceSeconds, 1, 3600);
  if (bbox) assertBoundingBox(bbox);
  const bboxFilter = bbox
    ? `AND lat BETWEEN {latMin: Float64} AND {latMax: Float64}
       AND lon BETWEEN {lonMin: Float64} AND {lonMax: Float64}`
    : "";
  const resultSet = await clickhouse().query({
    query: `
      SELECT
          icao24,
          callsign,
          origin_country,
          lon,
          lat,
          geo_altitude,
          velocity,
          heading,
          toUnixTimestamp(ts) AS ts
      FROM
      (
          SELECT
              icao24,
              callsign,
              origin_country,
              lon,
              lat,
              geo_altitude,
              velocity,
              heading,
              ts,
              on_ground
          FROM states_latest
          WHERE ts >= now() - toIntervalSecond({since: UInt32})
          ORDER BY ts DESC
          LIMIT 1 BY icao24
      )
      WHERE on_ground = 0
        ${bboxFilter}
    `,
    format: "JSONEachRow",
    query_params: { since: sinceSeconds, ...bbox },
  });
  return resultSet.json<LivePlaneRow>();
}
