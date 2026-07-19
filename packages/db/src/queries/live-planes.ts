import { clickhouse } from "../client";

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

export interface BoundingBoxParams {
  latMin: number;
  latMax: number;
  lonMin: number;
  lonMax: number;
}

export interface LivePlanesParams {
  bbox?: BoundingBoxParams;
  /** Lookback window; at the 45 s ingestion cadence, 90 s guarantees ≥1 poll. */
  sinceSeconds?: number;
}

/**
 * Last known State Vector of each airborne aircraft within the window.
 *
 * The latest vector per aircraft is selected FIRST (inner LIMIT 1 BY), and
 * on_ground/bbox filter that latest vector, not the whole window. Filtering
 * before picking the latest would resurrect an older airborne position for a
 * plane that has since landed or left the box (audit DB-04).
 */
export async function queryLivePlanes({
  bbox,
  sinceSeconds = 90,
}: LivePlanesParams = {}): Promise<LivePlaneRow[]> {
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
          FROM states
          WHERE ts > now() - toIntervalSecond({since: UInt32})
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
