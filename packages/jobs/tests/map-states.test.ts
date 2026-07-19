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
    const { rows, withoutPosition, invalid } = mapStateVectors(TIME, [full]);
    expect(withoutPosition).toBe(0);
    expect(invalid).toBe(0);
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

  test("vectors with null lon AND lat count as withoutPosition, not invalid", () => {
    const noPosition = [...full];
    noPosition[5] = null;
    noPosition[6] = null;
    const mapped = mapStateVectors(TIME, [noPosition, full]);
    expect(mapped.rows).toHaveLength(1);
    expect(mapped.withoutPosition).toBe(1);
    expect(mapped.invalid).toBe(0);
  });

  test("a half-missing position (only one of lon/lat null) is invalid", () => {
    const noLon = [...full];
    noLon[5] = null;
    const noLat = [...full];
    noLat[6] = null;
    const mapped = mapStateVectors(TIME, [noLon, noLat, full]);
    expect(mapped.rows).toHaveLength(1);
    expect(mapped.invalid).toBe(2);
  });

  test("truncated vectors (fewer than 12 fields) are invalid", () => {
    const truncated = full.slice(0, 8);
    const mapped = mapStateVectors(TIME, [truncated, full]);
    expect(mapped.rows).toHaveLength(1);
    expect(mapped.invalid).toBe(1);
  });

  test("a 12-field vector is accepted with geo_altitude null", () => {
    const short = full.slice(0, 12);
    const { rows, invalid } = mapStateVectors(TIME, [short]);
    expect(invalid).toBe(0);
    expect(rows[0]?.geo_altitude).toBeNull();
  });

  test("empty or malformed icao24 is invalid; uppercase is normalized", () => {
    const empty = [...full];
    empty[0] = "";
    const short = [...full];
    short[0] = "a835a";
    const nonHex = [...full];
    nonHex[0] = "zzzzzz";
    const numeric = [...full];
    numeric[0] = 123456;
    const upper = [...full];
    upper[0] = "A835AF";
    const mapped = mapStateVectors(TIME, [empty, short, nonHex, numeric, upper]);
    expect(mapped.invalid).toBe(4);
    expect(mapped.rows).toHaveLength(1);
    expect(mapped.rows[0]?.icao24).toBe("a835af");
  });

  test("out-of-range or non-finite coordinates are invalid", () => {
    const lonHigh = [...full];
    lonHigh[5] = 200;
    const latLow = [...full];
    latLow[6] = -95;
    const lonNaN = [...full];
    lonNaN[5] = Number.NaN;
    const latInf = [...full];
    latInf[6] = Number.POSITIVE_INFINITY;
    const lonString = [...full];
    lonString[5] = "-100.5";
    const mapped = mapStateVectors(TIME, [
      lonHigh,
      latLow,
      lonNaN,
      latInf,
      lonString,
      full,
    ]);
    expect(mapped.invalid).toBe(5);
    expect(mapped.rows).toHaveLength(1);
  });

  test("a non-boolean on_ground is invalid, never coerced to airborne", () => {
    const numeric = [...full];
    numeric[8] = 0;
    const missing = [...full];
    missing[8] = null;
    const mapped = mapStateVectors(TIME, [numeric, missing, full]);
    expect(mapped.invalid).toBe(2);
    expect(mapped.rows).toHaveLength(1);
  });

  test("a non-string origin_country or non-string callsign is invalid", () => {
    const badCountry = [...full];
    badCountry[2] = null;
    const badCallsign = [...full];
    badCallsign[1] = 42;
    const mapped = mapStateVectors(TIME, [badCountry, badCallsign, full]);
    expect(mapped.invalid).toBe(2);
    expect(mapped.rows).toHaveLength(1);
  });

  test("missing telemetry stays null (no invented zeros) and on_ground true → 1", () => {
    const sparse = [...full];
    sparse[7] = null; // baro_altitude
    sparse[8] = true; // on_ground
    sparse[9] = null; // velocity
    sparse[10] = null; // true_track
    sparse[11] = null; // vertical_rate
    sparse[13] = null; // geo_altitude
    const [row] = mapStateVectors(TIME, [sparse]).rows;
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
    expect(mapStateVectors(TIME, [grounded]).rows[0]?.baro_altitude).toBe(0);
  });

  test("null callsign becomes an empty string", () => {
    const anon = [...full];
    anon[1] = null;
    expect(mapStateVectors(TIME, [anon]).rows[0]?.callsign).toBe("");
  });

  test("null states (empty OpenSky response) → no rows", () => {
    expect(mapStateVectors(TIME, null)).toEqual({
      rows: [],
      withoutPosition: 0,
      invalid: 0,
    });
  });
});
