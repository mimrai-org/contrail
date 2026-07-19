import { clickhouse } from "./client";

export interface StateInsert {
  /** Epoch en segundos UTC (el `time` del poll de OpenSky). */
  ts: number;
  icao24: string;
  callsign: string;
  origin_country: string;
  lon: number;
  lat: number;
  /** null = telemetría ausente en el State Vector (ausencia != 0). */
  baro_altitude: number | null;
  geo_altitude: number | null;
  velocity: number | null;
  heading: number | null;
  vertical_rate: number | null;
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
