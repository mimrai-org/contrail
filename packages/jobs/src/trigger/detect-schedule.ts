import { logger, schedules } from "@trigger.dev/sdk";
import { currentWindow } from "@repo/db";
import { detectFlightEvents } from "./detect-flight-events";

/**
 * Keeps `flight_events` tracking live airspace.
 *
 * `ingest-live` fills `states` continuously; on its own that only makes the
 * *raw* record fresh. Detected events are a precompute (spec §4) — they exist
 * only where `detect-flight-events` has run. This schedule closes that gap: it
 * re-runs detection over the rolling Window (`currentWindow(now)`) on a cadence,
 * so the analyst always has recent anomalies to answer over, not a stale slice.
 *
 * It does not compute the interval itself: it triggers `detect-flight-events`
 * with no payload, and the task resolves `currentWindow(now)` in its own run
 * body. One definition of "the Window", evaluated as late as possible.
 *
 * Cadence — every 2 minutes, to keep events as live as the ingestion behind
 * them. Each rebuild EXCHANGEs a freshly built table over the rolling Window
 * (WINDOW_LOOKBACK_HOURS wide); successive runs overlap almost entirely, so a
 * manoeuvre truncated at the leading edge of one rebuild is re-evaluated and
 * completed by the next — the schedule is what makes that self-healing.
 *
 * Why not every 60s (matching ingest)? Detected events are *sustained*
 * manoeuvres — a 20-minute orbit is not detectable until ~20 minutes of it have
 * happened. That manoeuvre-duration latency dominates; polling faster than a
 * couple of minutes re-scans the same window for no fresher result and just
 * burns detector cost. 2 minutes is the point where the schedule stops being
 * the bottleneck. Tighten the cron if you want, but the events won't get
 * younger for it.
 *
 * Separate queue from the ingestion chain (see detect-flight-events.ts): this
 * never contends with `ingest-live`, and detection's own concurrency limit of 1
 * means a slow rebuild makes the next tick wait rather than racing the staging
 * table — at worst a beat is skipped, never doubled.
 */
export const detectSchedule = schedules.task({
  id: "detect-schedule",
  cron: "*/2 * * * *",
  machine: "micro",
  run: async () => {
    const window = currentWindow(Date.now());
    // Spread into a plain object: logger.info's fields are an index-signature
    // JSON type, which the AnalysisWindow interface does not satisfy.
    logger.info("Scheduled detection over the rolling Window", { ...window });
    // Fire-and-forget: the detection task owns its own retries, logging and
    // all-or-nothing publish. Waiting here would only hold a scheduler slot
    // open for a result the dashboard already surfaces.
    const handle = await detectFlightEvents.trigger({});
    return { triggeredRunId: handle.id, window };
  },
});
