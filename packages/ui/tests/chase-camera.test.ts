import { describe, expect, test } from "bun:test";
import { chaseFreeCamera } from "@repo/ui/openui/chase-camera";

/**
 * The free camera is the only way to sit level with an aircraft at altitude —
 * `jumpTo` can only look at the ground. These tests pin the geometry that keeps
 * the plane framed: the eye behind and above it, aimed at it at its own height.
 */
describe("chaseFreeCamera places the eye behind and above the aircraft", () => {
  const OPTS = { behindMeters: 1800, heightMeters: 700 };

  test("it looks at the aircraft at the aircraft's own altitude", () => {
    const pose = chaseFreeCamera({ lon: -98, lat: 29, bearing: 0, alt: 3000 }, OPTS);
    expect(pose.lookAt).toEqual({ lng: -98, lat: 29, altitude: 3000 });
  });

  test("the eye rides heightMeters above the aircraft, never at its altitude", () => {
    const pose = chaseFreeCamera({ lon: -98, lat: 29, bearing: 0, alt: 3000 }, OPTS);
    expect(pose.eye.altitude).toBe(3700);
  });

  test("flying north, the eye sits due south of the aircraft", () => {
    const pose = chaseFreeCamera({ lon: -98, lat: 29, bearing: 0, alt: 3000 }, OPTS);
    expect(pose.eye.lng).toBeCloseTo(-98, 9); // no east/west offset
    expect(pose.eye.lat).toBeLessThan(29); // behind = south of the plane
  });

  test("flying east, the eye sits due west of the aircraft", () => {
    const pose = chaseFreeCamera({ lon: -98, lat: 29, bearing: 90, alt: 3000 }, OPTS);
    expect(pose.eye.lat).toBeCloseTo(29, 9); // no north/south offset
    expect(pose.eye.lng).toBeLessThan(-98); // behind = west of the plane
  });
});

/**
 * The orbit offset is what lets a viewer walk around the aircraft mid-replay.
 * It is added to the *flight bearing*, not to north, so the rig stays welded to
 * the aircraft: whatever angle you choose, you keep that angle through a turn.
 */
describe("chaseFreeCamera orbits the aircraft", () => {
  const OPTS = { behindMeters: 1000, heightMeters: 200 };
  const TARGET = { lon: -98, lat: 29, bearing: 0, alt: 3000 };

  test("no offset is the classic chase shot", () => {
    const plain = chaseFreeCamera(TARGET, OPTS);
    const zeroed = chaseFreeCamera(TARGET, { ...OPTS, azimuthOffset: 0 });
    expect(zeroed).toEqual(plain);
  });

  test("ninety degrees puts the eye off a wingtip, not behind", () => {
    // Flying north with a +90 swing: the eye leaves due-south and goes due-west.
    const pose = chaseFreeCamera(TARGET, { ...OPTS, azimuthOffset: 90 });
    expect(pose.eye.lat).toBeCloseTo(29, 6);
    expect(pose.eye.lng).toBeLessThan(-98);
  });

  test("a hundred and eighty degrees flies the eye out in front", () => {
    const pose = chaseFreeCamera(TARGET, { ...OPTS, azimuthOffset: 180 });
    expect(pose.eye.lat).toBeGreaterThan(29); // ahead = north of a northbound plane
  });

  test("the offset follows the aircraft through a turn", () => {
    // Same offset, two headings 90 degrees apart: the eye must move with the
    // aircraft, so the two poses cannot coincide.
    const north = chaseFreeCamera(TARGET, { ...OPTS, azimuthOffset: 45 });
    const east = chaseFreeCamera({ ...TARGET, bearing: 90 }, { ...OPTS, azimuthOffset: 45 });
    expect(east.eye.lat).not.toBeCloseTo(north.eye.lat, 3);
  });

  test("it always looks at the aircraft, whatever the angle", () => {
    for (const azimuthOffset of [0, 45, 90, 180, 270, -30]) {
      const pose = chaseFreeCamera(TARGET, { ...OPTS, azimuthOffset });
      expect(pose.lookAt).toEqual({ lng: -98, lat: 29, altitude: 3000 });
      expect(pose.eye.altitude).toBe(3200);
    }
  });
});
