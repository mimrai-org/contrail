/**
 * The detection **lookback**: how far back each detection run re-scans `states`.
 *
 * This is NOT the range the analyst can answer over. Detected events are
 * retained and accumulate (ReplacingMergeTree, migration 0016), so the agent's
 * answerable span is the whole retained history — see `queryEventExtent`, which
 * is what the window-check guard and the system prompt actually read. This
 * function only governs the sliding slice the live schedule re-detects each
 * tick.
 *
 * It has to be a lookback rather than a point because the detectors find
 * *sustained* manoeuvres: to catch one that has just completed, and to re-record
 * one that was truncated at the previous tick's leading edge, a run must look
 * back far enough to contain the whole manoeuvre (up to 90 min) with margin.
 * Successive runs overlap almost entirely; the target's dedup collapses the
 * repeats and keeps the most complete version.
 *
 * Distinct from `Bounding Box` (space) and from a component's own lookback.
 */

/** How far back each detection run re-scans from "now". Sized to comfortably
 * contain the detectors' 10–90 min manoeuvre bands with margin, so a run always
 * sees a completing manoeuvre whole. */
export const WINDOW_LOOKBACK_HOURS = 6;

const WINDOW_LOOKBACK_MS = WINDOW_LOOKBACK_HOURS * 60 * 60 * 1000;

export interface AnalysisWindow {
  /** Inclusive start, UTC ISO 8601. */
  from: string;
  /** Exclusive end, UTC ISO 8601 — intervals are half-open, see
   * `resolveTimeWindow`. */
  to: string;
}

/**
 * The Window as of `nowMs`: `[now - {@link WINDOW_LOOKBACK_HOURS}h, now]`.
 *
 * Takes the clock as an argument (defaulting to `Date.now()`) so every reader
 * derives the same interval from one place, and so tests can pin a moment
 * rather than chase the wall clock. The end is `now` itself; the newest few
 * minutes of a still-unfolding manoeuvre may be truncated until the next
 * rebuild re-evaluates the window and completes it.
 */
export function currentWindow(nowMs: number = Date.now()): AnalysisWindow {
  return {
    from: new Date(nowMs - WINDOW_LOOKBACK_MS).toISOString(),
    to: new Date(nowMs).toISOString(),
  };
}
