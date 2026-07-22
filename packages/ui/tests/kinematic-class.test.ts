import { describe, expect, test } from "bun:test";
import {
  classifyTrack,
  JETLIKE_MIN_ALTITUDE,
  JETLIKE_MIN_SPEED,
  LIGHTLIKE_MAX_SPEED,
  type KinematicSample,
} from "@repo/ui/openui/kinematic-class";

/**
 * The rules these pin are the ones ADR-0010 argues for: the class summarises a
 * whole track rather than a moment, a null altitude never costs an aircraft a
 * class, and an unclassifiable track says so rather than guessing.
 */

/** A track of `count` vectors all at the same speed/altitude. */
function flat(count: number, velocity: number | null, alt: number | null = null): KinematicSample[] {
  return Array.from({ length: count }, () => ({ velocity, baro_altitude: alt }));
}

describe("classifyTrack summarises a track, not a moment", () => {
  test("an airliner that slows to 70 m/s on final is still jetlike", () => {
    // The failure this exists to prevent: the mesh popping to a light aircraft
    // during the approach of the flight it spent an hour cruising.
    const cruise = flat(100, 240, 11_000);
    const approach = flat(20, 70, 400);
    expect(classifyTrack([...cruise, ...approach])).toBe("jetlike");
  });

  test("one corrupt fast vector does not reclassify a light aircraft", () => {
    // p90, not max — a single 900 m/s spike in a Cessna track is a bad row.
    const track = [...flat(99, 55, 900), { velocity: 900, baro_altitude: 900 }];
    expect(classifyTrack(track)).toBe("lightlike");
  });
});

describe("classifyTrack cut points", () => {
  test("at the jetlike threshold it is jetlike", () => {
    expect(classifyTrack(flat(10, JETLIKE_MIN_SPEED))).toBe("jetlike");
  });

  test("just below the jetlike threshold, with no altitude, it is midrange", () => {
    expect(classifyTrack(flat(10, JETLIKE_MIN_SPEED - 1))).toBe("midrange");
  });

  test("at the lightlike threshold it is midrange, below it lightlike", () => {
    expect(classifyTrack(flat(10, LIGHTLIKE_MAX_SPEED))).toBe("midrange");
    expect(classifyTrack(flat(10, LIGHTLIKE_MAX_SPEED - 1))).toBe("lightlike");
  });
});

describe("classifyTrack and null altitude", () => {
  test("altitude promotes a mid-speed track to jetlike", () => {
    expect(classifyTrack(flat(10, 140, JETLIKE_MIN_ALTITUDE))).toBe("jetlike");
  });

  test("a fully null altitude never demotes a track", () => {
    // ADR-0008's draping mistake in another costume: a null must not be read
    // as a small, low, slow aircraft.
    expect(classifyTrack(flat(10, 240, null))).toBe("jetlike");
    expect(classifyTrack(flat(10, 120, null))).toBe("midrange");
  });

  test("altitude never demotes a fast track", () => {
    expect(classifyTrack(flat(10, 240, 300))).toBe("jetlike");
  });
});

describe("classifyTrack refuses to guess", () => {
  test("an empty track has no class", () => {
    expect(classifyTrack([])).toBeNull();
  });

  test("a track with no velocity at all has no class", () => {
    expect(classifyTrack(flat(10, null, 11_000))).toBeNull();
  });

  test("velocity alone is enough", () => {
    expect(classifyTrack([{ velocity: 240 }])).toBe("jetlike");
  });
});
