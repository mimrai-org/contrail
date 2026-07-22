import { describe, expect, test } from "bun:test";
import {
  attitudeBetween,
  bankFromTurnRate,
  bearingDelta,
  levelAttitude,
  MAX_BANK_DEGREES,
  type AttitudeSample,
} from "@repo/ui/openui/aircraft-attitude";

/** A drawn sample; defaults put the aircraft over Texas at 3 km. */
function sample(over: Partial<AttitudeSample> = {}): AttitudeSample {
  return { lon: -98, lat: 29, alt: 3000, bearing: 0, ts: 0, ...over };
}

describe("bearingDelta takes the short way round", () => {
  test("a turn through north is small, not 359 degrees", () => {
    // The exact failure that rules out differencing raw heading.
    expect(bearingDelta(359, 1)).toBe(2);
    expect(bearingDelta(1, 359)).toBe(-2);
  });

  test("right turns are positive, left turns negative", () => {
    expect(bearingDelta(10, 40)).toBe(30);
    expect(bearingDelta(40, 10)).toBe(-30);
  });
});

describe("bankFromTurnRate models a coordinated turn", () => {
  test("flying straight is wings level", () => {
    expect(bankFromTurnRate(0, 240)).toBe(0);
  });

  test("a right turn banks right, a left turn left", () => {
    expect(bankFromTurnRate(3, 100)).toBeGreaterThan(0);
    expect(bankFromTurnRate(-3, 100)).toBeLessThan(0);
  });

  test("a standard-rate turn at 100 m/s is a realistic bank", () => {
    // 3 deg/s at 100 m/s: atan(0.0524 * 100 / 9.81) ~= 28 degrees.
    expect(bankFromTurnRate(3, 100)).toBeCloseTo(28.1, 0);
  });

  test("the same turn rate banks harder the faster you fly", () => {
    expect(bankFromTurnRate(3, 200)).toBeGreaterThan(bankFromTurnRate(3, 100));
  });

  test("a noisy turn rate is clamped, not rendered knife-edge", () => {
    expect(bankFromTurnRate(400, 240)).toBe(MAX_BANK_DEGREES);
    expect(bankFromTurnRate(-400, 240)).toBe(-MAX_BANK_DEGREES);
  });

  test("below the speed floor the aircraft is drawn level", () => {
    // At a crawl the drawn bearing itself is meaningless, so no bank is claimed.
    expect(bankFromTurnRate(30, 2)).toBe(0);
  });
});

describe("attitudeBetween reads the drawn curve", () => {
  test("a climb gives a positive flight-path angle", () => {
    const previous = sample({ ts: 0, alt: 3000 });
    // ~1113 m north in 10 s (~111 m/s), rising 200 m.
    const current = sample({ ts: 10, lat: 29.01, alt: 3200 });
    const { flightPath } = attitudeBetween(previous, current);
    expect(flightPath).toBeGreaterThan(0);
    expect(flightPath).toBeCloseTo(10.2, 0);
  });

  test("a descent gives a negative flight-path angle", () => {
    const { flightPath } = attitudeBetween(
      sample({ ts: 0, alt: 3200 }),
      sample({ ts: 10, lat: 29.01, alt: 3000 }),
    );
    expect(flightPath).toBeLessThan(0);
  });

  test("level flight is level", () => {
    const { flightPath, bank } = attitudeBetween(
      sample({ ts: 0 }),
      sample({ ts: 10, lat: 29.01 }),
    );
    expect(flightPath).toBeCloseTo(0, 9);
    expect(bank).toBe(0);
  });

  test("an orbiting aircraft banks rather than flying wings-level", () => {
    // The case the whole bank model exists for: `orbit` is a detected Event
    // kind, and a level aircraft in one looks broken.
    const { bank } = attitudeBetween(
      sample({ ts: 0, bearing: 0 }),
      sample({ ts: 10, lat: 29.01, bearing: 30 }),
    );
    expect(bank).toBeGreaterThan(5);
  });

  test("the bearing passed through is the current one", () => {
    const { bearing } = attitudeBetween(
      sample({ ts: 0, bearing: 0 }),
      sample({ ts: 10, lat: 29.01, bearing: 30 }),
    );
    expect(bearing).toBe(30);
  });

  test("a paused replay is not a manoeuvre", () => {
    // Same timestamp both sides — seek and pause both produce this.
    const still = attitudeBetween(sample({ ts: 5, bearing: 42 }), sample({ ts: 5, bearing: 42 }));
    expect(still).toEqual(levelAttitude(42));
  });

  test("a backwards step is not a manoeuvre either", () => {
    const back = attitudeBetween(sample({ ts: 10, bearing: 42 }), sample({ ts: 4, bearing: 42 }));
    expect(back).toEqual(levelAttitude(42));
  });
});
