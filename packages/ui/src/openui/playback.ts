/**
 * The arithmetic behind Trajectory replay, kept pure and separate from React.
 *
 * Every acceptance criterion of the replay layer is a statement about these
 * functions — that a speed change does not jump the marker, that pause holds
 * position, that the profile cursor and the map marker cannot disagree — so
 * they are testable without mounting a component or running a frame loop.
 *
 * The unit of time here is **epoch seconds**, matching a State Vector's `ts`.
 * Wall-clock deltas arrive in milliseconds, because that is what
 * `requestAnimationFrame` hands over.
 */

import { curvePointAt } from "@repo/ui/openui/spline";

/** Replay speeds, as multiples of real time. */
export const PLAYBACK_SPEEDS = [1, 10, 60] as const;

export type PlaybackSpeed = (typeof PLAYBACK_SPEEDS)[number];

export interface AdvanceParams {
  /** Current playback position, epoch seconds. */
  clock: number;
  /** Wall-clock time since the previous frame, milliseconds. */
  elapsedMs: number;
  speed: PlaybackSpeed;
  /** Last playable instant, epoch seconds — the final State Vector. */
  end: number;
}

export interface AdvanceResult {
  clock: number;
  /** True once the clock has reached the end and playback should stop. */
  finished: boolean;
}

/**
 * Moves the clock forward by one frame.
 *
 * Integrating `elapsed × speed` from the *current* position is what keeps a
 * mid-playback speed change from jumping the marker: the new rate applies to
 * the next frame onward and nothing recomputes where the aircraft "should"
 * have been by now. A formulation like `start + (now - startedAt) × speed`
 * would teleport on every speed change, which is the bug this shape exists to
 * make impossible.
 */
export function advanceClock({
  clock,
  elapsedMs,
  speed,
  end,
}: AdvanceParams): AdvanceResult {
  // A negative or absurd delta means the tab was backgrounded or the clock
  // stepped; treat it as no time passed rather than skipping the aircraft
  // across the map.
  const delta = elapsedMs > 0 && elapsedMs < 1000 ? (elapsedMs / 1000) * speed : 0;
  const next = clock + delta;
  return next >= end ? { clock: end, finished: true } : { clock: next, finished: false };
}

/** The fraction of the interval elapsed, clamped to [0, 1]. */
export function progressFraction(clock: number, start: number, end: number): number {
  if (end <= start) return 0;
  return Math.min(1, Math.max(0, (clock - start) / (end - start)));
}

export interface SeekParams {
  /** Pointer position, viewport pixels. */
  clientX: number;
  /** The profile container's bounding rect. */
  left: number;
  width: number;
  /** Pixels of the container the plot area does not occupy. */
  insetLeft: number;
  insetRight: number;
  start: number;
  end: number;
}

/**
 * The instant a click on the profile refers to.
 *
 * The exact inverse of `progressFraction` plus the cursor's own positioning
 * arithmetic — same insets, same interval. Written as one function so that
 * clicking where the cursor is drawn cannot mean a different time than the
 * cursor is drawn at.
 */
export function seekTarget({
  clientX,
  left,
  width,
  insetLeft,
  insetRight,
  start,
  end,
}: SeekParams): number {
  const plotWidth = width - insetLeft - insetRight;
  if (plotWidth <= 0) return start;
  const fraction = Math.min(1, Math.max(0, (clientX - left - insetLeft) / plotWidth));
  return start + fraction * (end - start);
}

/** The minimum a point needs to be positioned and oriented on the map. */
export interface PathPoint {
  ts: number;
  lon: number;
  lat: number;
}

export interface Position {
  lon: number;
  lat: number;
  /** Degrees clockwise from north, for rotating the aircraft symbol. */
  bearing: number;
}

/**
 * Initial great-circle bearing from one point to the next, in degrees.
 *
 * Derived from the segment rather than read from the State Vector's `heading`
 * field: heading is ~8% null in the Window, and an aircraft symbol pointing
 * north because the value was absent is a claim the data does not support.
 * The segment always has a direction.
 */
export function bearingBetween(a: PathPoint, b: PathPoint): number {
  const toRad = Math.PI / 180;
  const lat1 = a.lat * toRad;
  const lat2 = b.lat * toRad;
  const dLon = (b.lon - a.lon) * toRad;
  const y = Math.sin(dLon) * Math.cos(lat2);
  const x =
    Math.cos(lat1) * Math.sin(lat2) -
    Math.sin(lat1) * Math.cos(lat2) * Math.cos(dLon);
  return (Math.atan2(y, x) / toRad + 360) % 360;
}

/**
 * Where the aircraft is at `clock`, on the curve that is drawn for it.
 *
 * Interpolation is not decoration. Vectors are ~25 s apart at the observed p50
 * cadence, so stepping vector-to-vector would render as a stutter at 1× and a
 * strobe at 60×.
 *
 * This used to read: "Straight-line between samples, deliberately... A smoother
 * curve would look better and be a different claim about where the aircraft
 * was." The second half of that was wrong, and the reasoning is worth keeping
 * because it is easy to re-derive. A straight segment between two vectors is
 * *already* a claim about where the aircraft was in between — it is linear
 * interpolation. Swapping it for a curve that still passes through every
 * observed vector does not add a claim, it changes the shape of one that was
 * always being made, and the curve is the better guess: aircraft do not fly
 * polygons.
 *
 * The first half was right and still governs: the marker must sit on the drawn
 * path. Both call `curvePointAt` with the same segment and the same local
 * parameter, so drift is impossible by construction rather than by agreement.
 */
export function interpolatePosition(
  path: readonly PathPoint[],
  clock: number,
): Position | null {
  if (path.length === 0) return null;
  const first = path[0]!;
  if (path.length === 1) return { lon: first.lon, lat: first.lat, bearing: 0 };

  const last = path[path.length - 1]!;
  if (clock <= first.ts) {
    return { lon: first.lon, lat: first.lat, bearing: bearingBetween(first, path[1]!) };
  }
  if (clock >= last.ts) {
    const previous = path[path.length - 2]!;
    return { lon: last.lon, lat: last.lat, bearing: bearingBetween(previous, last) };
  }

  // Binary search for the last vector at or before the clock. A linear scan
  // would be O(n) per frame over up to 2,000 vectors, sixty times a second.
  let low = 0;
  let high = path.length - 1;
  while (high - low > 1) {
    const mid = (low + high) >> 1;
    if (path[mid]!.ts <= clock) low = mid;
    else high = mid;
  }

  const a = path[low]!;
  const b = path[low + 1]!;
  const span = b.ts - a.ts;
  // Two vectors sharing a timestamp would divide by zero; sit on the earlier
  // one rather than producing NaN coordinates that silently blank the marker.
  const f = span > 0 ? (clock - a.ts) / span : 0;

  const here = curvePointAt(path, low, f);
  return { ...here, bearing: curveBearing(path, low, f) };
}

/**
 * Which way the curve is heading at `u` along segment `index`.
 *
 * Sampled either side rather than differentiated: the closed-form tangent of a
 * non-uniform Catmull-Rom is long enough to be worth avoiding for a value that
 * only has to be accurate to a fraction of a degree of icon rotation. The
 * offset stays inside the segment so the sample never crosses a vector, where
 * the tangent legitimately changes.
 */
function curveBearing(path: readonly PathPoint[], index: number, u: number): number {
  const EPSILON = 0.01;
  const before = curvePointAt(path, index, Math.max(0, u - EPSILON));
  const after = curvePointAt(path, index, Math.min(1, u + EPSILON));
  // Degrees carry no `ts`, and bearingBetween only reads lon/lat.
  return bearingBetween(before as PathPoint, after as PathPoint);
}

/**
 * The aircraft's barometric altitude (metres, MSL) at `clock`.
 *
 * The vertical companion to `interpolatePosition`: it lifts the marker and the
 * chase camera to the same height the elevated path is drawn at, so the plane
 * rides its own ribbon rather than floating above or below it. Nulls are
 * bridged in time and the ends held flat — the identical rule `elevatedCurve`
 * uses for the line, kept in step by sharing nothing but that description.
 *
 * `null` only when the path carries no altitude at all; a coverage-gated track
 * (the only kind that reaches altitude mode) always has some, so in practice
 * this returns a number wherever the marker exists.
 */
export function interpolateAltitude(
  path: readonly { ts: number; baro_altitude: number | null }[],
  clock: number,
): number | null {
  let prev: { ts: number; alt: number } | null = null;
  for (const row of path) {
    if (row.baro_altitude == null) continue;
    const here = { ts: row.ts, alt: row.baro_altitude };
    if (row.ts === clock) return here.alt;
    if (row.ts > clock) {
      if (!prev) return here.alt; // before the first known reading: hold flat
      const span = here.ts - prev.ts;
      return span > 0 ? prev.alt + (here.alt - prev.alt) * ((clock - prev.ts) / span) : prev.alt;
    }
    prev = here;
  }
  // After the last known reading (or none at all).
  return prev ? prev.alt : null;
}

/**
 * Whether an Event is happening at `clock`.
 *
 * Half-open on the right so that back-to-back Events never both read as live,
 * and inclusive on the left so a zero-length Event still lights up on the
 * frame it starts.
 */
export function isEventLive(
  event: { started_at: number; ended_at: number },
  clock: number,
): boolean {
  return clock >= event.started_at && clock < Math.max(event.ended_at, event.started_at + 1);
}
