/**
 * Kinematic Class: how an aircraft *flew*, read off its own State Vectors.
 *
 * This is the only thing the cinematic aircraft mesh is allowed to vary on, and
 * the reason is ADR-0010. Three aircraft shapes look like a claim about
 * aircraft *type*, and `states` cannot make that claim — it carries no
 * `typecode`, no registration, no category. `typecode` exists only in the
 * frozen Zenodo `flights` archive, which by construction has no row for an
 * aircraft aloft now. So the mesh says the smaller true thing instead: this
 * aircraft flies like a jet / like a turboprop-ish middle / like a light
 * aircraft.
 *
 * The `-like` suffix on every value is load-bearing, not decoration. It travels
 * with the value into prop names, tooltips and logs, so the hedge cannot drift
 * away from the claim the way a footnote does.
 *
 * Pure arithmetic, no React and no Mapbox — the same discipline `spline.ts`,
 * `playback.ts` and `chase-camera.ts` keep, so every rule here is assertable in
 * `bun test` with no browser.
 */

/** The three shapes the Aircraft Marker can take. Never an aircraft type. */
export type KinematicClass = "jetlike" | "midrange" | "lightlike";

/**
 * The subset of a State Vector classification reads. Structural, so a
 * `TrajectoryRow` satisfies it directly without a mapping step that could
 * silently drop a field.
 */
export interface KinematicSample {
  /** Ground speed in m/s, or null — `states` leaves it null more often than
   *  position, though far less often than `baro_altitude`. */
  velocity: number | null;
  /** Metres above sea level, or null. Only ever refines a decision velocity
   *  has already made; it never makes one alone. */
  baro_altitude?: number | null;
}

/**
 * Speed cut points, m/s.
 *
 * 150 m/s is ~290 kt and 80 m/s ~155 kt. These are drafts, deliberately
 * exported and deliberately in a tested module: they are the numbers most
 * likely to move once real tracks have been watched, and moving them should be
 * a one-line change with a test that says what broke.
 */
export const JETLIKE_MIN_SPEED = 150;
export const LIGHTLIKE_MAX_SPEED = 80;

/**
 * Altitude that can promote a `midrange` track to `jetlike`, metres.
 *
 * Only ever promotes, never demotes. A fast aircraft that never reported an
 * altitude must not fall down a class for it — that is the draping mistake
 * ADR-0008 named, wearing different clothes.
 */
export const JETLIKE_MIN_ALTITUDE = 7_500;

/**
 * The percentile both summaries are taken at.
 *
 * Not the max: one corrupt vector should not reclassify a whole track. Not the
 * median either — a track is mostly climb, cruise and descent, and the median
 * of a short flight can sit well below what the aircraft actually sustained.
 * p90 is "what this aircraft was capable of holding", which is the claim the
 * shape is making.
 */
const PERCENTILE = 0.9;

/**
 * The p90 of the finite values in `values`, or null if there are none.
 *
 * Nearest-rank on a sorted copy. Sample counts here are in the hundreds, so the
 * sort is free and the exactness is worth more than an online estimator.
 */
function percentile(values: readonly number[]): number | null {
  const finite = values.filter((v) => Number.isFinite(v));
  if (finite.length === 0) return null;
  const sorted = [...finite].sort((a, b) => a - b);
  const rank = Math.ceil(PERCENTILE * sorted.length) - 1;
  return sorted[Math.min(Math.max(rank, 0), sorted.length - 1)]!;
}

/**
 * Classify a whole track. Once — never per frame.
 *
 * Per-frame classification would render the same airliner `lightlike` on final
 * and `jetlike` at cruise: the class would describe the *moment* rather than
 * the aircraft, and the mesh would visibly pop between geometries mid-replay,
 * which reads as a bug rather than as a statement. So the summary is taken over
 * the track and held for its whole replay.
 *
 * Returns `null` when there is nothing to classify — no samples, or not one
 * finite velocity among them. `null` means "no class", and the caller's answer
 * to that is the sprite, not a guessed shape.
 */
export function classifyTrack(samples: readonly KinematicSample[]): KinematicClass | null {
  const speed = percentile(samples.map((s) => s.velocity ?? Number.NaN));
  if (speed == null) return null;

  if (speed >= JETLIKE_MIN_SPEED) return "jetlike";
  if (speed < LIGHTLIKE_MAX_SPEED) return "lightlike";

  // Between the cut points, altitude breaks the tie upward only. A track
  // cruising above 7.5 km at 140 m/s is a jet in the descent, not a turboprop;
  // a track with no altitude at all stays `midrange` rather than being punished
  // for a null.
  const altitude = percentile(samples.map((s) => s.baro_altitude ?? Number.NaN));
  if (altitude != null && altitude >= JETLIKE_MIN_ALTITUDE) return "jetlike";
  return "midrange";
}
