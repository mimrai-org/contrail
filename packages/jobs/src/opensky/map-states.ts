import type { StateInsert } from "@repo/db";

/**
 * Un State Vector de /states/all: array posicional (índices 0–17 según la doc
 * REST de OpenSky). Solo usamos 0–2, 5–11 y 13; el salto es intencional.
 */
export type RawStateVector = readonly unknown[];

function num(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

function str(value: unknown): string {
  return typeof value === "string" ? value : "";
}

/**
 * Mapea la respuesta de un Live Poll a filas de `states`. Descarta vectores
 * sin posición; el resto de nulls caen a 0/"" (las columnas no son Nullable).
 * `time` es el epoch en segundos que devuelve OpenSky junto a los vectores.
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
      baro_altitude: num(s[7]),
      geo_altitude: num(s[13]),
      velocity: num(s[9]),
      heading: num(s[10]),
      vertical_rate: num(s[11]),
      on_ground: s[8] === true ? 1 : 0,
    });
  }
  return rows;
}
