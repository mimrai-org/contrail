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

/**
 * The 3D chase target: a position *and altitude* plus the travel direction.
 *
 * The altitude is what separates this from `ChaseTarget`. It is only ever set
 * from a coverage-gated track (ADR-0008), so the height driving the eye is real
 * or honestly interpolated — never the fabricated value the terrain-relative
 * chase was built to avoid.
 */
export interface ChaseTarget3D extends ChaseTarget {
  /** Metres above sea level. */
  alt: number;
}

/** An eye and a point to look at, both in lng/lat/altitude — no Mapbox types. */
export interface FreeChasePose {
  eye: { lng: number; lat: number; altitude: number };
  lookAt: { lng: number; lat: number; altitude: number };
}

export interface FreeChaseOptions {
  /** Horizontal distance the eye sits behind the aircraft, metres. */
  behindMeters: number;
  /** How far above the aircraft's own altitude the eye sits, metres. */
  heightMeters: number;
  /**
   * Degrees the eye is swung around the aircraft from directly behind it,
   * positive clockwise seen from above. 0 is the classic chase shot.
   *
   * The rig stays *aircraft-relative*: the offset is added to the flight
   * bearing rather than being an absolute compass direction, so a viewer who
   * swings round to the left wingtip keeps looking at the left wingtip through
   * every turn the aircraft makes, instead of being swept back behind it.
   */
  azimuthOffset?: number;
}

/**
 * A true 3D chase pose: the eye behind and above the aircraft, aimed at it.
 *
 * `jumpTo`/`easeTo` cannot do this — their camera height is a function of zoom
 * and the *centre's* ground elevation, so they can only ever look at the dirt,
 * never sit level with a 3 km orbit. The free-camera API can, and this returns
 * exactly the two points it needs: `eye` becomes the camera position, `lookAt`
 * (carrying the aircraft's own altitude) becomes `lookAtPoint(..., altitude)`.
 *
 * Pure geometry like the rest of this file: the caller turns `eye` into a
 * `MercatorCoordinate` and applies the pose, so this stays testable and
 * framework-free.
 */
export function chaseFreeCamera(
  target: ChaseTarget3D,
  { behindMeters, heightMeters, azimuthOffset = 0 }: FreeChaseOptions,
): FreeChasePose {
  // The compass direction from the aircraft *to* the eye: opposite the travel
  // bearing at rest, swung by the viewer's orbit offset. Adding 180 here is
  // what used to be the two minus signs below.
  const eyeBearingRad = (target.bearing + 180 + azimuthOffset) * TO_RAD;
  const cosLat = Math.cos(target.lat * TO_RAD);

  const dLat = (behindMeters / METERS_PER_DEG_LAT) * Math.cos(eyeBearingRad);
  const dLon =
    cosLat < 1e-6
      ? 0
      : (behindMeters / (METERS_PER_DEG_LAT * cosLat)) * Math.sin(eyeBearingRad);

  return {
    eye: {
      lng: target.lon + dLon,
      lat: target.lat + dLat,
      altitude: target.alt + heightMeters,
    },
    lookAt: { lng: target.lon, lat: target.lat, altitude: target.alt },
  };
}

/** Smooth-in-out easing for the entry/exit transition. Symmetric quadratic. */
export function easeInOutQuad(t: number): number {
  return t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
}
