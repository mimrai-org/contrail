import type { StateInsert } from "@repo/db";

/**
 * A State Vector from /states/all: a positional array (indices 0-17 per the
 * OpenSky REST docs). We only use 0-2, 5-11 and 13; the gaps are intentional.
 */
export type RawStateVector = readonly unknown[];

export interface MappedStates {
  rows: StateInsert[];
  /** Vectors with a null position (lon/lat) — expected per the API contract,
   * they simply cannot be plotted. */
  withoutPosition: number;
  /** Vectors that violate the positional contract (ticket 04): truncated,
   * wrong types, out-of-range coordinates, invalid ICAO24 or on_ground.
   * Never inserted — a contract change upstream must be observable, not
   * silently corrupt data (STD-05). */
  invalid: number;
}

/** ICAO24 is a 24-bit transponder address serialized as 6 hex chars. */
const ICAO24_RE = /^[0-9a-f]{6}$/i;

/** Indices 0-11 must exist for a vector to be interpretable; index 13
 * (geo_altitude) is optional telemetry and may be absent in short vectors. */
const MIN_VECTOR_LENGTH = 12;

function numOrNull(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

/**
 * Maps a Live Poll response to `states` rows. Missing telemetry is preserved
 * as null (absence != 0, see migration 0005). `time` is the epoch in seconds
 * that OpenSky returns alongside the vectors.
 */
export function mapStateVectors(
  time: number,
  states: readonly RawStateVector[] | null,
): MappedStates {
  const mapped: MappedStates = { rows: [], withoutPosition: 0, invalid: 0 };
  if (!states) return mapped;
  for (const s of states) {
    if (s.length < MIN_VECTOR_LENGTH) {
      mapped.invalid += 1;
      continue;
    }
    const icao24 = s[0];
    const callsign = s[1];
    const originCountry = s[2];
    const lon = s[5];
    const lat = s[6];
    const onGround = s[8];
    if (
      typeof icao24 !== "string" ||
      !ICAO24_RE.test(icao24) ||
      (callsign !== null && typeof callsign !== "string") ||
      typeof originCountry !== "string" ||
      typeof onGround !== "boolean"
    ) {
      mapped.invalid += 1;
      continue;
    }
    if (lon === null && lat === null) {
      mapped.withoutPosition += 1;
      continue;
    }
    if (
      typeof lon !== "number" ||
      !Number.isFinite(lon) ||
      lon < -180 ||
      lon > 180 ||
      typeof lat !== "number" ||
      !Number.isFinite(lat) ||
      lat < -90 ||
      lat > 90
    ) {
      mapped.invalid += 1;
      continue;
    }
    mapped.rows.push({
      ts: time,
      icao24: icao24.toLowerCase(),
      callsign: (callsign ?? "").trim(),
      origin_country: originCountry,
      lon,
      lat,
      baro_altitude: numOrNull(s[7]),
      geo_altitude: numOrNull(s[13]),
      velocity: numOrNull(s[9]),
      heading: numOrNull(s[10]),
      vertical_rate: numOrNull(s[11]),
      on_ground: onGround ? 1 : 0,
    });
  }
  return mapped;
}
