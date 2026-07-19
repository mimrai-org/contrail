import { describe, expect, test } from "bun:test";
import {
  assertBoundingBox,
  assertIntInRange,
} from "../src/queries/validate";

describe("assertIntInRange", () => {
  test("accepts integers inside the bounds, inclusive", () => {
    expect(() => assertIntInRange("limit", 1, 1, 1000)).not.toThrow();
    expect(() => assertIntInRange("limit", 1000, 1, 1000)).not.toThrow();
  });

  test("rejects out-of-range, fractional and non-finite values", () => {
    expect(() => assertIntInRange("limit", 0, 1, 1000)).toThrow(RangeError);
    expect(() => assertIntInRange("limit", 1001, 1, 1000)).toThrow(RangeError);
    expect(() => assertIntInRange("limit", 10.5, 1, 1000)).toThrow(RangeError);
    expect(() => assertIntInRange("limit", Number.NaN, 1, 1000)).toThrow(
      RangeError,
    );
    expect(() =>
      assertIntInRange("limit", Number.POSITIVE_INFINITY, 1, 1000),
    ).toThrow(RangeError);
  });

  test("names the offending parameter in the message", () => {
    expect(() => assertIntInRange("sinceSeconds", 0, 1, 3600)).toThrow(
      /sinceSeconds/,
    );
  });
});

describe("assertBoundingBox", () => {
  const conus = { latMin: 24, latMax: 50, lonMin: -125, lonMax: -66 };

  test("accepts a sane bounding box", () => {
    expect(() => assertBoundingBox(conus)).not.toThrow();
  });

  test("rejects coordinates outside the geographic domain", () => {
    expect(() => assertBoundingBox({ ...conus, latMax: 91 })).toThrow(
      RangeError,
    );
    expect(() => assertBoundingBox({ ...conus, lonMin: -181 })).toThrow(
      RangeError,
    );
    expect(() => assertBoundingBox({ ...conus, latMin: Number.NaN })).toThrow(
      RangeError,
    );
  });

  test("rejects inverted or empty boxes", () => {
    expect(() =>
      assertBoundingBox({ latMin: 50, latMax: 24, lonMin: -125, lonMax: -66 }),
    ).toThrow(RangeError);
    expect(() =>
      assertBoundingBox({ latMin: 24, latMax: 24, lonMin: -125, lonMax: -66 }),
    ).toThrow(RangeError);
  });
});
