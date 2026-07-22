import { AbortTaskRunError, logger, metadata, schemaTask } from "@trigger.dev/sdk";
import { z } from "zod";
import { clickhouse, currentWindow, rebuildFlightEvents } from "@repo/db";

/**
 * Detection as a durable task rather than a script (spec §7): it gives the
 * Trigger.dev story an analytical pillar alongside the ingestion chain, and it
 * makes the rebuild observable and re-runnable while detector thresholds are
 * being tuned — which is a repeated, iterative activity, not a one-off.
 *
 * Reads `states`, writes `flight_events` via staging + EXCHANGE. It touches
 * neither the ingestion chain's queue nor its data.
 */

export const DETECT_TASK_ID = "detect-flight-events";

export const detectFlightEvents = schemaTask({
  id: DETECT_TASK_ID,
  schema: z.object({
    /** Omit both to detect over the rolling lookback (`currentWindow(now)`) —
     * what the scheduled trigger and a bare dashboard run do, so `flight_events`
     * tracks live airspace. Pass an explicit interval to re-detect a specific
     * span. Resolved in the run body, not as a schema default, because the
     * default has to be evaluated at run time, not when the task module loads.
     * Never hard-code the dates — the lookback is defined once, in @repo/db. */
    from: z.string().optional(),
    to: z.string().optional(),
    /** "append" (default) accumulates into the retained history; "replace"
     * EXCHANGEs a fresh table into place, discarding all prior events — for a
     * clean wipe while tuning detector thresholds. See RebuildFlightEventsParams. */
    mode: z.enum(["append", "replace"]).default("append"),
  }),
  /**
   * An EXPLICITLY NAMED queue, and the name is the whole point.
   *
   * `ingest-live` declares an unnamed inline `queue: { concurrencyLimit: 1 }`.
   * Naming this one makes the separation explicit at the declaration instead
   * of relying on how the SDK derives a queue identity for an unnamed inline
   * queue. The chain relies on its concurrency of 1 plus tag reconciliation to
   * stay a singleton (see src/chain.ts, JOBS-01/STD-01), and anything sharing
   * that queue would stall behind it and risk being cancelled by the watchdog
   * as a stray run — the interference the ticket's last criterion forbids.
   *
   * The limit of 1 is also a correctness requirement in its own right: two
   * concurrent rebuilds would race on the same `flight_events_staging` table,
   * and the loser would publish a half-built staging table (whether it swaps or
   * appends).
   */
  queue: { name: "detection", concurrencyLimit: 1 },
  machine: "micro",
  maxDuration: 600,
  // A rebuild is a pure recompute with no external dependency to flake on: if
  // the SQL is wrong, three attempts produce the same failure three times and
  // bury the real error under retries. ClickHouse being unreachable is worth
  // one retry, not three.
  retry: { maxAttempts: 2 },
  run: async (payload) => {
    // A rolling default resolved at run time: an omitted interval means "the
    // last WINDOW_LOOKBACK_HOURS as of now", which is what keeps flight_events
    // fresh. An explicit payload (threshold tuning, backfill) wins.
    const fallback = currentWindow(Date.now());
    const interval = {
      from: payload.from ?? fallback.from,
      to: payload.to ?? fallback.to,
    };
    logger.info("Rebuilding flight_events", { ...interval, mode: payload.mode });

    let result;
    try {
      result = await rebuildFlightEvents(clickhouse(), {
        ...interval,
        mode: payload.mode,
        onDetector: (stat) => {
          // Per-detector, as it lands, so tuning is legible from the dashboard
          // without waiting for the whole rebuild.
          // Spread into a plain object: both APIs take an index-signature
          // JSON type, which an interface does not satisfy.
          logger.info(`Detector ${stat.kind} finished`, { ...stat });
          metadata.set(stat.kind, { ...stat });
        },
      });
    } catch (error) {
      if (error instanceof RangeError) {
        // A bad interval is a broken payload, not a transient failure. Retrying
        // it just produces the same RangeError twice.
        throw new AbortTaskRunError(error.message);
      }
      // Anything else fails the run loudly. `flight_events` is untouched —
      // the publish (append or swap) never happened — and the partial staging
      // table is left behind as evidence.
      logger.error("Detection failed; flight_events left unchanged", {
        error: error instanceof Error ? error.message : String(error),
      });
      throw error;
    }

    if (result.emptyKinds.length > 0) {
      // Not a failure, and over a live rolling Window not even a surprise:
      // genuinely quiet skies produce no orbits or sharp turns for a stretch.
      // Logged at info, not warn — the only shape worth alarm is EVERY kind
      // empty, run after run, which points at thin or stalled ingestion rather
      // than a calm afternoon. That pattern is visible in the dashboard without
      // crying wolf on each quiet tick.
      const allEmpty = result.emptyKinds.length === result.stats.length;
      // Call on `logger` directly — the Trigger logger's methods rely on their
      // `this`, so hoisting one into a variable (`const log = logger.warn`)
      // detaches it and crashes on `this._LoggerAPI`.
      const fields = { emptyKinds: result.emptyKinds, allEmpty, ...interval };
      if (allEmpty) {
        logger.warn("Some detectors produced no Events", fields);
      } else {
        logger.info("Some detectors produced no Events", fields);
      }
    }

    logger.info("flight_events published", {
      total: result.total,
      elapsedMs: result.elapsedMs,
      perKind: Object.fromEntries(result.stats.map((s) => [s.kind, s.events])),
    });
    return result;
  },
});
