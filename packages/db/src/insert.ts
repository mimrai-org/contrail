import { clickhouse } from "./client";

export interface StateInsert {
  /** Epoch en segundos UTC (el `time` del poll de OpenSky). */
  ts: number;
  icao24: string;
  callsign: string;
  origin_country: string;
  lon: number;
  lat: number;
  baro_altitude: number;
  geo_altitude: number;
  velocity: number;
  heading: number;
  vertical_rate: number;
  on_ground: 0 | 1;
}

export async function insertStates(rows: StateInsert[]): Promise<void> {
  if (rows.length === 0) return;
  await clickhouse().insert({
    table: "states",
    values: rows,
    format: "JSONEachRow",
  });
}
