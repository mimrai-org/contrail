import { describe, expect, test } from "bun:test";
import {
  advanceClock,
  bearingBetween,
  interpolatePosition,
  isEventLive,
  progressFraction,
  seekTarget,
  PLAYBACK_SPEEDS,
} from "@repo/ui/openui/playback";

/** A minimal four-point path: one degree east per minute, then a turn north. */
const PATH = [
  { ts: 1000, lon: -75, lat: 38 },
  { ts: 1060, lon: -74, lat: 38 },
  { ts: 1120, lon: -73, lat: 38 },
  { ts: 1180, lon: -73, lat: 39 },
];

describe("advanceClock", () => {
  test("advances by elapsed × speed", () => {
    expect(advanceClock({ clock: 0, elapsedMs: 100, speed: 1, end: 1e6 }).clock).toBeCloseTo(0.1);
    expect(advanceClock({ clock: 0, elapsedMs: 100, speed: 60, end: 1e6 }).clock).toBeCloseTo(6);
  });

  test("a speed change does not jump the marker", () => {
    // The acceptance criterion, stated as arithmetic: replaying the same frame
    // at a new speed continues from where the last frame left it. A
    // start-anchored formulation would teleport here.
    const atOneX = advanceClock({ clock: 500, elapsedMs: 16, speed: 1, end: 1e6 });
    const then60 = advanceClock({ clock: atOneX.clock, elapsedMs: 16, speed: 60, end: 1e6 });
    expect(then60.clock - atOneX.clock).toBeCloseTo(0.96);
    expect(then60.clock).toBeGreaterThan(atOneX.clock);
    // And crucially, it did not restart from the beginning of the interval.
    expect(then60.clock).toBeGreaterThan(500);
  });

  test("pausing and resuming holds position", () => {
    // Pause is the absence of frames, so the invariant is simply that no frame
    // moves the clock on its own.
    const paused = 742.5;
    expect(advanceClock({ clock: paused, elapsedMs: 0, speed: 60, end: 1e6 }).clock).toBe(paused);
  });

  test("clamps at the end and reports finished exactly once it arrives", () => {
    const result = advanceClock({ clock: 999, elapsedMs: 100, speed: 60, end: 1000 });
    expect(result.clock).toBe(1000);
    expect(result.finished).toBe(true);
    expect(advanceClock({ clock: 0, elapsedMs: 16, speed: 1, end: 1000 }).finished).toBe(false);
  });

  test("ignores absurd frame deltas rather than skipping the aircraft across the map", () => {
    // A backgrounded tab hands back a delta of seconds. At 60× that would be
    // minutes of flight in one frame.
    expect(advanceClock({ clock: 100, elapsedMs: 30_000, speed: 60, end: 1e6 }).clock).toBe(100);
    expect(advanceClock({ clock: 100, elapsedMs: -5, speed: 1, end: 1e6 }).clock).toBe(100);
  });

  test("offers the three documented speeds", () => {
    expect([...PLAYBACK_SPEEDS]).toEqual([1, 10, 60]);
  });
});

describe("interpolatePosition", () => {
  test("is exact at a sample and halfway between two", () => {
    expect(interpolatePosition(PATH, 1000)).toMatchObject({ lon: -75, lat: 38 });
    const mid = interpolatePosition(PATH, 1030);
    expect(mid!.lon).toBeCloseTo(-74.5);
    expect(mid!.lat).toBeCloseTo(38);
  });

  test("moves continuously between samples — the smoothness criterion", () => {
    // Stepping vector-to-vector would produce a staircase: many frames with an
    // identical position, then a jump. Assert every frame advances, and that
    // no single frame covers a whole 60 s segment.
    let previous = interpolatePosition(PATH, 1000)!.lon;
    for (let t = 1001; t <= 1060; t += 1) {
      const lon = interpolatePosition(PATH, t)!.lon;
      expect(lon).toBeGreaterThan(previous);
      expect(lon - previous).toBeLessThan(0.1);
      previous = lon;
    }
  });

  test("clamps outside the path rather than extrapolating", () => {
    expect(interpolatePosition(PATH, 0)).toMatchObject({ lon: -75, lat: 38 });
    expect(interpolatePosition(PATH, 99_999)).toMatchObject({ lon: -73, lat: 39 });
  });

  test("returns null for an empty path and survives a single point", () => {
    expect(interpolatePosition([], 1000)).toBeNull();
    expect(interpolatePosition([{ ts: 1, lon: 2, lat: 3 }], 500)).toMatchObject({
      lon: 2,
      lat: 3,
    });
  });

  test("does not produce NaN when two vectors share a timestamp", () => {
    const duplicated = [
      { ts: 100, lon: -75, lat: 38 },
      { ts: 100, lon: -74, lat: 38 },
      { ts: 200, lon: -73, lat: 38 },
    ];
    const at = interpolatePosition(duplicated, 100)!;
    expect(Number.isNaN(at.lon)).toBe(false);
    expect(Number.isNaN(at.lat)).toBe(false);
  });
});

describe("bearingBetween", () => {
  test("reads due east and due north from the segment", () => {
    expect(bearingBetween(PATH[0]!, PATH[1]!)).toBeCloseTo(90, 0);
    expect(bearingBetween(PATH[2]!, PATH[3]!)).toBeCloseTo(0, 0);
  });

  test("is always a real bearing, never a default north", () => {
    // The reason it is derived from the segment at all: heading is ~8% null in
    // the Window, and a symbol pointing north because a value was absent is a
    // claim the data does not support.
    for (let i = 0; i < PATH.length - 1; i += 1) {
      const bearing = bearingBetween(PATH[i]!, PATH[i + 1]!);
      expect(Number.isFinite(bearing)).toBe(true);
      expect(bearing).toBeGreaterThanOrEqual(0);
      expect(bearing).toBeLessThan(360);
    }
  });
});

describe("progressFraction", () => {
  test("maps the interval onto [0, 1] and clamps beyond it", () => {
    expect(progressFraction(1000, 1000, 1180)).toBe(0);
    expect(progressFraction(1090, 1000, 1180)).toBeCloseTo(0.5);
    expect(progressFraction(1180, 1000, 1180)).toBe(1);
    expect(progressFraction(0, 1000, 1180)).toBe(0);
    expect(progressFraction(9999, 1000, 1180)).toBe(1);
  });

  test("does not divide by zero on a zero-length path", () => {
    expect(progressFraction(5, 5, 5)).toBe(0);
  });
});

describe("seekTarget", () => {
  // The profile's real geometry: 64px Y axis, 12px right margin.
  const geometry = { left: 100, width: 476, insetLeft: 64, insetRight: 12 };
  const span = { start: 1000, end: 1180 };

  test("maps the plot's left and right edges to the ends of the path", () => {
    expect(seekTarget({ clientX: 164, ...geometry, ...span })).toBe(1000);
    expect(seekTarget({ clientX: 564, ...geometry, ...span })).toBe(1180);
  });

  test("clamps outside the plot rather than seeking off the path", () => {
    expect(seekTarget({ clientX: 0, ...geometry, ...span })).toBe(1000);
    expect(seekTarget({ clientX: 9999, ...geometry, ...span })).toBe(1180);
  });

  test("round-trips against progressFraction — click where the cursor is, get that time", () => {
    // The invariant that matters: the cursor's position and the click target
    // are inverses. If they ever disagree, scrubbing lands somewhere other
    // than where the user aimed.
    for (const clock of [1000, 1045, 1090, 1179, 1180]) {
      const fraction = progressFraction(clock, span.start, span.end);
      const plotWidth = geometry.width - geometry.insetLeft - geometry.insetRight;
      const clientX = geometry.left + geometry.insetLeft + fraction * plotWidth;
      expect(seekTarget({ clientX, ...geometry, ...span })).toBeCloseTo(clock, 6);
    }
  });

  test("does not divide by zero before the container has been laid out", () => {
    expect(
      seekTarget({ clientX: 50, left: 0, width: 0, insetLeft: 64, insetRight: 12, ...span }),
    ).toBe(1000);
  });
});

describe("isEventLive", () => {
  const event = { started_at: 1000, ended_at: 1060 };

  test("lights up across its own interval and not outside it", () => {
    expect(isEventLive(event, 999)).toBe(false);
    expect(isEventLive(event, 1000)).toBe(true);
    expect(isEventLive(event, 1059)).toBe(true);
    expect(isEventLive(event, 1060)).toBe(false);
  });

  test("a zero-length event still lights up on the frame it starts", () => {
    expect(isEventLive({ started_at: 1000, ended_at: 1000 }, 1000)).toBe(true);
  });

  test("back-to-back events are never both live", () => {
    const next = { started_at: 1060, ended_at: 1120 };
    expect(isEventLive(event, 1060) && isEventLive(next, 1060)).toBe(false);
  });
});
