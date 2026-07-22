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
