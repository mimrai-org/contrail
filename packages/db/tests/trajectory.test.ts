import { describe, expect, test } from "bun:test";
import { assertIcao24 } from "../src/queries/validate";
import { MAX_TRAJECTORY_VECTORS } from "../src/queries/trajectory";

describe("assertIcao24", () => {
  test("accepts a 6-hex-character address", () => {
    expect(assertIcao24("ae6291")).toBe("ae6291");
    expect(assertIcao24("000000")).toBe("000000");
    expect(assertIcao24("ffffff")).toBe("ffffff");
  });

  test("lowercases, because ingestion writes lowercase", () => {
    // The sort key is (icao24, ts); an uppercase address would match nothing
    // and look like a legitimately empty Trajectory.
    expect(assertIcao24("AE6291")).toBe("ae6291");
    expect(assertIcao24("Ae6291")).toBe("ae6291");
  });

  test("rejects wrong lengths and non-hex characters", () => {
    expect(() => assertIcao24("ae629")).toThrow(RangeError);
    expect(() => assertIcao24("ae62911")).toThrow(RangeError);
    expect(() => assertIcao24("zzzzzz")).toThrow(RangeError);
    expect(() => assertIcao24("")).toThrow(RangeError);
  });

  test("rejects non-strings, including a callsign-shaped mistake", () => {
    expect(() => assertIcao24(undefined)).toThrow(RangeError);
    expect(() => assertIcao24(123456)).toThrow(RangeError);
    // A caller reaching for the callsign instead of the address must fail
    // loudly rather than return an empty path.
    expect(() => assertIcao24("AMX405")).toThrow(RangeError);
  });

  test("names the parameter and shows the offending value", () => {
    expect(() => assertIcao24("nope")).toThrow(/icao24 must be 6 hex/);
  });
});

describe("MAX_TRAJECTORY_VECTORS", () => {
  test("comfortably covers the longest trajectory the detectors surface", () => {
    // A five-hour orbiter at the observed p50 cadence of 25 s.
    const longestExpected = (5 * 60 * 60) / 25;
    expect(MAX_TRAJECTORY_VECTORS).toBeGreaterThan(longestExpected);
  });
});
