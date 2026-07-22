/**
 * Chase camera for the Trajectory's cinematic replay.
 *
 * A deliberate choice of *chase* over true cockpit POV. A first-person camera
 * would have to sit at the aircraft's own altitude, and `baro_altitude` is
 * ~70% null on the demo subject — placing the eye at an interpolated height is
 * exactly the "show an altitude the aircraft never reported" the component
 * spends its energy avoiding. The chase camera is terrain-relative instead: it
 * rides a fixed height above the ground behind the aircraft, so a missing
 * altitude never moves the eye. Honest, and it still reads as immersive.
 *
 * Pure geometry, no Mapbox types, so it stays testable and framework-free —
 * the same discipline `playback.ts` and `spline.ts` keep.
 */

/** What the camera follows: a position and the direction it is travelling. */
export interface ChaseTarget {
  lon: number;
  lat: number;
  /** Degrees clockwise from north — the tangent of the drawn curve, never the null-prone State Vector heading. */
  bearing: number;
}

/** A Mapbox camera pose, in exactly the fields `easeTo`/`jumpTo` take. */
export interface ChaseCamera {
  center: [number, number];
  bearing: number;
  pitch: number;
  zoom: number;
}

export interface ChaseOptions {
  zoom: number;
  pitch: number;
}

const TO_RAD = Math.PI / 180;
const METERS_PER_DEG_LAT = 111_320;

/**
 * How far ahead of the aircraft the geographic centre sits, in metres.
 *
 * The camera bearing equals the flight bearing, so pushing the centre forward
 * along that bearing drops the aircraft into the lower third of the frame —
 * the chase framing, with open sky and track ahead. Centre it on the aircraft
 * and the plane sits dead-centre, which reads as a top-down marker that
 * happens to be tilted, not a camera behind a moving thing.
 */
const LOOKAHEAD_METERS = 1200;

/**
 * The camera pose that frames `target` from behind and above.
 *
 * Both `easeTo` (the entry transition) and the per-frame `jumpTo` follow call
 * this, so the pose the transition eases *to* is the same pose the follow
 * holds — no seam where the camera jumps as control changes hands.
 */
export function chaseCamera(target: ChaseTarget, options: ChaseOptions): ChaseCamera {
  const bearingRad = target.bearing * TO_RAD;
  const cosLat = Math.cos(target.lat * TO_RAD);

  const dLat = (LOOKAHEAD_METERS / METERS_PER_DEG_LAT) * Math.cos(bearingRad);
  // Guard the pole singularity: cosLat → 0 would send the longitude offset to
  // infinity. No demo aircraft flies there, but a NaN centre blanks the map.
  const dLon =
    cosLat < 1e-6
      ? 0
      : (LOOKAHEAD_METERS / (METERS_PER_DEG_LAT * cosLat)) * Math.sin(bearingRad);

  return {
    center: [target.lon + dLon, target.lat + dLat],
    bearing: target.bearing,
    pitch: options.pitch,
    zoom: options.zoom,
  };
}

/** Smooth-in-out easing for the entry/exit transition. Symmetric quadratic. */
export function easeInOutQuad(t: number): number {
  return t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
}
