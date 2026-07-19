import type { StateInsert } from "@repo/db";

/**
 * A State Vector from /states/all: a positional array (indices 0-17 per the
 * OpenSky REST docs). We only use 0-2, 5-11 and 13; the gaps are intentional.
 */
export type RawStateVector = readonly unknown[];

function numOrNull(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function str(value: unknown): string {
  return typeof value === "string" ? value : "";
}

/**
 * Maps a Live Poll response to `states` rows. Vectors without a position are
 * discarded; missing telemetry is preserved as null (absence != 0, see
 * migration 0005). `time` is the epoch in seconds that OpenSky returns
 * alongside the vectors.
 */
export function mapStateVectors(
  time: number,
  states: readonly RawStateVector[] | null,
): StateInsert[] {
  if (!states) return [];
  const rows: StateInsert[] = [];
  for (const s of states) {
    const lon = s[5];
    const lat = s[6];
    if (typeof lon !== "number" || typeof lat !== "number") continue;
    rows.push({
      ts: time,
      icao24: str(s[0]),
      callsign: str(s[1]).trim(),
      origin_country: str(s[2]),
      lon,
      lat,
      baro_altitude: numOrNull(s[7]),
      geo_altitude: numOrNull(s[13]),
      velocity: numOrNull(s[9]),
      heading: numOrNull(s[10]),
      vertical_rate: numOrNull(s[11]),
      on_ground: s[8] === true ? 1 : 0,
    });
  }
  return rows;
}
