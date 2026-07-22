import { describe, expect, test } from "bun:test";
import { interpolateAltitude, interpolatePosition } from "@repo/ui/openui/playback";
import {
  curveCoordinates,
  curvePointAt,
  curveSpanCoordinates,
  elevatedCurve,
  ELEVATION_SAMPLES,
  type ElevationPoint,
} from "@repo/ui/openui/spline";

/**
 * The curve is allowed to invent path *between* observed State Vectors — that
 * is what any line between two samples does — but it is never allowed to move
 * one. Every test here is a way of asserting that boundary, because it is the
 * whole argument for smoothing being honest.
 */

/** Four points: two straight legs east, then a hard left turn north. */
const PATH = [
  { ts: 1000, lon: -75, lat: 38 },
  { ts: 1060, lon: -74, lat: 38 },
  { ts: 1120, lon: -73, lat: 38 },
  { ts: 1180, lon: -73, lat: 39 },
];

/** A tight turn-back, the shape that makes uniform Catmull-Rom overshoot. */
const HAIRPIN = [
  { ts: 0, lon: 0, lat: 0 },
  { ts: 60, lon: 1, lat: 0 },
  { ts: 120, lon: 1.02, lat: 0.02 },
  { ts: 180, lon: 0, lat: 0.04 },
];

describe("the curve passes through every observed vector", () => {
  test("segment ends land exactly on their vectors", () => {
    for (let index = 0; index < PATH.length - 1; index += 1) {
      const start = curvePointAt(PATH, index, 0);
      const end = curvePointAt(PATH, index, 1);
      expect(start.lon).toBeCloseTo(PATH[index]!.lon, 10);
      expect(start.lat).toBeCloseTo(PATH[index]!.lat, 10);
      expect(end.lon).toBeCloseTo(PATH[index + 1]!.lon, 10);
      expect(end.lat).toBeCloseTo(PATH[index + 1]!.lat, 10);
    }
  });

  test("every observed vector appears in the drawn coordinates", () => {
    const drawn = curveCoordinates(PATH);
    for (const point of PATH) {
      const hit = drawn.some(
        ([lon, lat]) => Math.abs(lon - point.lon) < 1e-9 && Math.abs(lat - point.lat) < 1e-9,
      );
      expect(hit).toBe(true);
    }
  });

  test("the drawn path starts and ends on the first and last vector", () => {
    const drawn = curveCoordinates(PATH);
    expect(drawn[0]).toEqual([-75, 38]);
    expect(drawn[drawn.length - 1]).toEqual([-73, 39]);
  });
});

describe("the curve does not invent shape where there is none", () => {
  test("collinear vectors stay collinear — no wobble on a straight cruise", () => {
    // Three points along lat 38: nothing about the data suggests deviation, so
    // a curve that bulges here would be fabricating a manoeuvre.
    for (let step = 0; step <= 10; step += 1) {
      expect(curvePointAt(PATH, 0, step / 10).lat).toBeCloseTo(38, 9);
    }
  });

  test("a hairpin overshoots by a negligible fraction of the turn", () => {
    // Centripetal parameterisation guarantees no cusps and no self-
    // intersections — *not* zero overshoot, which an earlier version of this
    // test wrongly asserted. It fails by 0.00015°, about 17 m on a ~110 km
    // leg. Worth pinning as a bound rather than deleting: the property that
    // matters is that the curve does not visibly bulge outside the turn the
    // vectors describe, and a regression to uniform parameterisation would
    // blow through this by orders of magnitude.
    const apex = Math.max(HAIRPIN[1]!.lon, HAIRPIN[2]!.lon);
    const leg = Math.abs(HAIRPIN[1]!.lon - HAIRPIN[0]!.lon);

    let worst = 0;
    for (let step = 0; step <= 20; step += 1) {
      worst = Math.max(worst, curvePointAt(HAIRPIN, 1, step / 20).lon - apex);
    }
    expect(worst).toBeLessThan(leg * 0.01);
  });
});

describe("degenerate input degrades rather than blanking the path", () => {
  test("duplicate vectors produce no NaN", () => {
    // Two reports at the same position collapse a knot interval. NaN
    // coordinates would silently erase the whole LineString.
    const duplicated = [
      { ts: 0, lon: 5, lat: 5 },
      { ts: 60, lon: 5, lat: 5 },
      { ts: 120, lon: 6, lat: 5 },
      { ts: 180, lon: 7, lat: 5 },
    ];
    for (const [lon, lat] of curveCoordinates(duplicated)) {
      expect(Number.isFinite(lon)).toBe(true);
      expect(Number.isFinite(lat)).toBe(true);
    }
  });

  test("paths too short to curve are passed through unchanged", () => {
    // Positional only — curveCoordinates never reads `ts`.
    expect(curveCoordinates([])).toEqual([]);
    expect(curveCoordinates([{ lon: 1, lat: 2 }])).toEqual([[1, 2]]);
    expect(
      curveCoordinates([
        { lon: 1, lat: 2 },
        { lon: 3, lat: 4 },
      ]),
    ).toEqual([
      [1, 2],
      [3, 4],
    ]);
  });
});

describe("an Event's lit span is a subset of the drawn curve", () => {
  const key = ([lon, lat]: [number, number]) => `${lon},${lat}`;

  test("every span coordinate is a coordinate the full path drew", () => {
    // The whole point of curveSpanCoordinates: it slices the drawn curve, never
    // re-splines the sliced vectors. So each returned point must be byte-for-
    // byte one the full tessellation already produced — same segments, same
    // steps, same floats.
    const drawn = new Set(curveCoordinates(PATH).map(key));
    for (const point of curveSpanCoordinates(PATH, 1040, 1140)) {
      expect(drawn.has(key(point))).toBe(true);
    }
  });

  test("a span covering the whole interval reproduces the full path exactly", () => {
    expect(curveSpanCoordinates(PATH, 0, 1e12)).toEqual(curveCoordinates(PATH));
  });

  test("an Event beginning before the path starts at the first vector, not earlier", () => {
    // queryFlightEvents matches on overlap, so started_at can precede the drawn
    // path. The slice must clamp to what is drawn rather than run off the front.
    const span = curveSpanCoordinates(PATH, 0, 1090);
    expect(span[0]).toEqual([-75, 38]);
  });

  test("a window over the early legs excludes the final vector", () => {
    const span = curveSpanCoordinates(PATH, 1000, 1090);
    const hitsLast = span.some(([lon, lat]) => lon === -73 && lat === 39);
    expect(hitsLast).toBe(false);
  });

  test("paths too short to curve degrade rather than throw", () => {
    expect(curveSpanCoordinates([], 0, 100)).toEqual([]);
    expect(curveSpanCoordinates([{ ts: 50, lon: 1, lat: 2 }], 0, 100)).toEqual([[1, 2]]);
    // A single vector outside the window contributes nothing to light.
    expect(curveSpanCoordinates([{ ts: 500, lon: 1, lat: 2 }], 0, 100)).toEqual([]);
  });
});

describe("elevatedCurve lifts the path to altitude, honestly", () => {
  const CLIMB: ElevationPoint[] = [
    { ts: 0, lon: 0, lat: 0, alt: 1000 },
    { ts: 60, lon: 1, lat: 0, alt: 2000 },
    { ts: 120, lon: 2, lat: 0, alt: 3000 },
    { ts: 180, lon: 3, lat: 0, alt: 4000 },
  ];

  test("geometry is exactly the flat drawn curve — one ribbon, two heights", () => {
    // The elevated ribbon and the ground track must never diverge in plan view.
    expect(elevatedCurve(CLIMB).coordinates).toEqual(curveCoordinates(CLIMB));
  });

  test("z grid spans the true altitude range and climbs monotonically", () => {
    const { zSamples } = elevatedCurve(CLIMB);
    expect(zSamples).toHaveLength(ELEVATION_SAMPLES);
    expect(zSamples[0]).toBeCloseTo(1000, 5);
    expect(zSamples[zSamples.length - 1]).toBeCloseTo(4000, 5);
    for (let i = 1; i < zSamples.length; i += 1) {
      expect(zSamples[i]!).toBeGreaterThanOrEqual(zSamples[i - 1]! - 1e-6);
    }
  });

  test("every z sample is a finite number — at-interpolated throws otherwise", () => {
    // Even with a null in the middle, the grid must carry no null/NaN.
    const withHole: ElevationPoint[] = [
      { ts: 0, lon: 0, lat: 0, alt: 1000 },
      { ts: 60, lon: 1, lat: 0, alt: null },
      { ts: 120, lon: 2, lat: 0, alt: 3000 },
      { ts: 180, lon: 3, lat: 0, alt: 3200 },
    ];
    for (const z of elevatedCurve(withHole).zSamples) expect(Number.isFinite(z)).toBe(true);
  });

  test("coverage is the non-null altitude fraction the gate reads", () => {
    expect(elevatedCurve(CLIMB).coverage).toBe(1);
    const half: ElevationPoint[] = [
      { ts: 0, lon: 0, lat: 0, alt: 1000 },
      { ts: 60, lon: 1, lat: 0, alt: null },
      { ts: 120, lon: 2, lat: 0, alt: 3000 },
      { ts: 180, lon: 3, lat: 0, alt: null },
    ];
    expect(elevatedCurve(half).coverage).toBe(0.5);
  });

  test("an all-null path reports zero coverage and never leaves the ground", () => {
    const grounded: ElevationPoint[] = [
      { ts: 0, lon: 0, lat: 0, alt: null },
      { ts: 60, lon: 1, lat: 0, alt: null },
      { ts: 120, lon: 2, lat: 0, alt: null },
    ];
    const result = elevatedCurve(grounded);
    expect(result.coverage).toBe(0);
    expect(result.zSamples.every((z) => z === 0)).toBe(true);
  });
});

describe("interpolateAltitude keeps the plane on its ribbon", () => {
  const ROWS = [
    { ts: 0, baro_altitude: 1000 },
    { ts: 60, baro_altitude: 2000 },
    { ts: 120, baro_altitude: null },
    { ts: 180, baro_altitude: 4000 },
  ];

  test("at a known reading it returns that altitude", () => {
    expect(interpolateAltitude(ROWS, 60)).toBe(2000);
  });

  test("between readings it interpolates linearly", () => {
    expect(interpolateAltitude(ROWS, 30)).toBeCloseTo(1500, 6);
  });

  test("it bridges a null by spanning the surrounding known readings", () => {
    // 90 s sits between the 60 s (2000) and 180 s (4000) known readings, the
    // 120 s null skipped — a quarter of the way across, so 2500.
    expect(interpolateAltitude(ROWS, 90)).toBeCloseTo(2500, 6);
  });

  test("before the first and after the last known reading it holds flat", () => {
    expect(interpolateAltitude(ROWS, -10)).toBe(1000);
    expect(interpolateAltitude(ROWS, 999)).toBe(4000);
  });

  test("a path with no altitude at all is null, not a fabricated height", () => {
    expect(interpolateAltitude([{ ts: 0, baro_altitude: null }], 0)).toBeNull();
  });
});

describe("the marker cannot drift off the drawn path", () => {
  test("at a vector's timestamp the marker is exactly on that vector", () => {
    for (const point of PATH) {
      const at = interpolatePosition(PATH, point.ts)!;
      expect(at.lon).toBeCloseTo(point.lon, 9);
      expect(at.lat).toBeCloseTo(point.lat, 9);
    }
  });

  test("mid-segment the marker sits on the curve, not on the chord", () => {
    // Segment 2 is the turn, where curve and straight line genuinely differ.
    // Same segment index and same local parameter as the renderer uses.
    const onCurve = curvePointAt(PATH, 2, 0.5);
    const marker = interpolatePosition(PATH, 1150)!;
    expect(marker.lon).toBeCloseTo(onCurve.lon, 9);
    expect(marker.lat).toBeCloseTo(onCurve.lat, 9);
  });

  test("bearing turns through the curve rather than jumping at vectors", () => {
    // The chord bearing is constant within a segment and steps at each vector;
    // a tangent bearing changes continuously. Assert it actually varies across
    // the turn, which is the visible difference.
    const early = interpolatePosition(PATH, 1125)!.bearing;
    const late = interpolatePosition(PATH, 1175)!.bearing;
    expect(Math.abs(late - early)).toBeGreaterThan(1);
  });
});
