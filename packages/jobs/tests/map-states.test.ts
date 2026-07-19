import { describe, expect, test } from "bun:test";
import { mapStateVectors } from "../src/opensky/map-states";

// Real /states/all positional vector (indices 0-16, OpenSky REST docs).
const full = [
  "a835af", // 0 icao24
  "UAL123  ", // 1 callsign (padded)
  "United States", // 2 origin_country
  1753000000, // 3 time_position
  1753000010, // 4 last_contact
  -100.5, // 5 longitude
  39.2, // 6 latitude
  10668.0, // 7 baro_altitude
  false, // 8 on_ground
  250.5, // 9 velocity
  87.3, // 10 true_track
  0.5, // 11 vertical_rate
  null, // 12 sensors
  11000.2, // 13 geo_altitude
  "3456", // 14 squawk
  false, // 15 spi
  0, // 16 position_source
];

const TIME = 1753000015;

describe("mapStateVectors", () => {
  test("maps a full vector to StateInsert with the poll's ts", () => {
    const rows = mapStateVectors(TIME, [full]);
    expect(rows).toEqual([
      {
        ts: TIME,
        icao24: "a835af",
        callsign: "UAL123",
        origin_country: "United States",
        lon: -100.5,
        lat: 39.2,
        baro_altitude: 10668.0,
        geo_altitude: 11000.2,
        velocity: 250.5,
        heading: 87.3,
        vertical_rate: 0.5,
        on_ground: 0,
      },
    ]);
  });

  test("discards vectors without a position (null lat or lon)", () => {
    const noLon = [...full];
    noLon[5] = null;
    const noLat = [...full];
    noLat[6] = null;
    expect(mapStateVectors(TIME, [noLon, noLat, full])).toHaveLength(1);
  });

  test("missing telemetry stays null (no invented zeros) and on_ground true → 1", () => {
    const sparse = [...full];
    sparse[7] = null; // baro_altitude
    sparse[8] = true; // on_ground
    sparse[9] = null; // velocity
    sparse[10] = null; // true_track
    sparse[11] = null; // vertical_rate
    sparse[13] = null; // geo_altitude
    const [row] = mapStateVectors(TIME, [sparse]);
    expect(row).toMatchObject({
      baro_altitude: null,
      velocity: null,
      heading: null,
      vertical_rate: null,
      geo_altitude: null,
      on_ground: 1,
    });
  });

  test("a real 0 altitude is kept as 0, not null", () => {
    const grounded = [...full];
    grounded[7] = 0;
    expect(mapStateVectors(TIME, [grounded])[0]?.baro_altitude).toBe(0);
  });

  test("null callsign becomes an empty string", () => {
    const anon = [...full];
    anon[1] = null;
    expect(mapStateVectors(TIME, [anon])[0]?.callsign).toBe("");
  });

  test("null states (empty OpenSky response) → no rows", () => {
    expect(mapStateVectors(TIME, null)).toEqual([]);
  });
});
