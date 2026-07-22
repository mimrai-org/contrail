/**
 * The Aircraft Marker's attitude: which way the mesh points, in three axes.
 *
 * The sprite it replaces had exactly one degree of freedom — `icon-rotate`, fed
 * the drawn curve's tangent, explicitly never the null-prone State Vector
 * `heading`. A mesh has three, and each is a separate honesty question that
 * ADR-0010 answers:
 *
 * - **Yaw** is the drawn tangent, unchanged from the sprite.
 * - **Flight path** is the drawn ribbon's own slope. Deliberately *not* called
 *   pitch: an aircraft's pitch attitude differs from its flight-path angle by
 *   angle of attack, which nothing here can know. The mesh is aligned to the
 *   path it is drawn on, and claims no more.
 * - **Bank** is modelled, not measured. `states` has no roll. But `orbit` is a
 *   first-class Event kind, and a detected orbit drawn wings-level would be the
 *   one manoeuvre the detectors hunt for and the renderer refuses to show. So
 *   bank is inferred from the drawn curve's turn rate under the standard
 *   coordinated-turn relation, and clamped.
 *
 * Every input comes from the *drawn* curve, which is the same thing ADR-0008
 * established for altitude: a segment between two vectors is drawn, not
 * observed, in every dimension. Bank is that principle applied to attitude.
 *
 * Pure trigonometry, no Mapbox and no three.js, so it is assertable in
 * `bun test` — the discipline `chase-camera.ts` and `spline.ts` keep.
 */

const TO_RAD = Math.PI / 180;
const TO_DEG = 180 / Math.PI;
const METERS_PER_DEG_LAT = 111_320;
const GRAVITY = 9.80665;

/**
 * Bank ceiling, degrees.
 *
 * Bounds the invention. A noisy pair of drawn samples can produce an enormous
 * turn rate over a short interval, and unclamped that snaps the aircraft to
 * knife-edge — which reads as a glitch, not a manoeuvre. 35° is also close to
 * the steepest bank a transport aircraft holds in normal operation, so the
 * clamp rarely binds on real flying and always binds on noise.
 */
export const MAX_BANK_DEGREES = 35;

/**
 * Slowest ground speed the coordinated-turn model is applied at, m/s.
 *
 * `tan φ = ω·v / g` sends bank toward zero as speed falls, which is correct,
 * but at near-zero speed the *bearing* itself is numerically meaningless — two
 * drawn samples a metre apart can differ by 180°. Below this the aircraft is
 * simply drawn wings-level.
 */
const MIN_BANK_SPEED = 20;

/** One sample of the drawn curve: where the marker is, and when. */
export interface AttitudeSample {
  lon: number;
  lat: number;
  /** Metres above sea level, from the drawn altitude ribbon. */
  alt: number;
  /** Degrees clockwise from north — the tangent of the drawn curve. */
  bearing: number;
  /** Epoch seconds. */
  ts: number;
}

/** How the mesh is oriented, all in degrees. */
export interface AircraftAttitude {
  /** Clockwise from north. Drives the mesh the way `icon-rotate` drove the sprite. */
  bearing: number;
  /** Positive = climbing. The drawn ribbon's slope, not a pitch attitude. */
  flightPath: number;
  /** Positive = right wing down. Modelled from turn rate; clamped to ±MAX_BANK_DEGREES. */
  bank: number;
}

/** Wings-level, path-level: what a single sample or a degenerate pair yields. */
export function levelAttitude(bearing: number): AircraftAttitude {
  return { bearing, flightPath: 0, bank: 0 };
}

/**
 * The signed shortest turn from `from` to `to`, degrees in (-180, 180].
 *
 * The 0/360 wrap is exactly why raw `heading` differencing was rejected: a
 * naive subtraction turns a one-degree turn through north into a 359° one, and
 * at typical sample spacing that is a bank of several thousand degrees before
 * the clamp catches it.
 */
export function bearingDelta(from: number, to: number): number {
  return ((((to - from) % 360) + 540) % 360) - 180;
}

/**
 * Bank angle from a turn rate, via the coordinated-turn relation `tan φ = ω·v/g`.
 *
 * `turnRate` is degrees per second (signed, positive = turning right), `speed`
 * is ground speed in m/s. Result is degrees, clamped to ±MAX_BANK_DEGREES.
 */
export function bankFromTurnRate(turnRate: number, speed: number): number {
  if (!Number.isFinite(turnRate) || !Number.isFinite(speed) || speed < MIN_BANK_SPEED) {
    return 0;
  }
  const omega = turnRate * TO_RAD;
  const bank = Math.atan((omega * speed) / GRAVITY) * TO_DEG;
  return Math.max(-MAX_BANK_DEGREES, Math.min(MAX_BANK_DEGREES, bank));
}

/** Planar metres between two drawn samples. Same equirectangular treatment
 *  `chase-camera.ts` uses — well inside a wing's width over one frame. */
function groundDistance(a: AttitudeSample, b: AttitudeSample): number {
  const cosLat = Math.cos(((a.lat + b.lat) / 2) * TO_RAD);
  const dy = (b.lat - a.lat) * METERS_PER_DEG_LAT;
  const dx = (b.lon - a.lon) * METERS_PER_DEG_LAT * cosLat;
  return Math.hypot(dx, dy);
}

/**
 * The attitude implied by moving from `previous` to `current`.
 *
 * Both samples are points on the drawn curve, so the whole result is a
 * statement about the curve rather than about any single observation. A
 * non-advancing or backwards pair (a paused replay, a seek) yields the current
 * bearing wings-level rather than a divide-by-zero: holding still is not a
 * manoeuvre.
 */
export function attitudeBetween(
  previous: AttitudeSample,
  current: AttitudeSample,
): AircraftAttitude {
  const dt = current.ts - previous.ts;
  if (!(dt > 0)) return levelAttitude(current.bearing);

  const ground = groundDistance(previous, current);
  const speed = ground / dt;

  // Flight path from the ribbon's own rise over its own run. When the aircraft
  // is not advancing horizontally there is no slope to speak of — a vertical
  // line is not a climb angle.
  const rise = current.alt - previous.alt;
  const flightPath = ground > 0 ? Math.atan2(rise, ground) * TO_DEG : 0;

  const bank = bankFromTurnRate(bearingDelta(previous.bearing, current.bearing) / dt, speed);

  return { bearing: current.bearing, flightPath, bank };
}
