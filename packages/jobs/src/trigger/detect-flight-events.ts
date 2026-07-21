import { AbortTaskRunError, logger, metadata, schemaTask } from "@trigger.dev/sdk";
import { z } from "zod";
import { DEMO_WINDOW, clickhouse, rebuildFlightEvents } from "@repo/db";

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
    /** Defaults to the Window, so a bare trigger from the dashboard rebuilds
     * exactly what the demo reads. Never hard-code these dates — the Window is
     * defined once, in @repo/db. */
    from: z.string().default(DEMO_WINDOW.from),
    to: z.string().default(DEMO_WINDOW.to),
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
   * and the loser would EXCHANGE a half-built table into place.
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
    logger.info("Rebuilding flight_events", payload);

    let result;
    try {
      result = await rebuildFlightEvents(clickhouse(), {
        ...payload,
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
      // the EXCHANGE never happened — and the partial staging table is left
      // behind as evidence.
      logger.error("Detection failed; flight_events left unchanged", {
        error: error instanceof Error ? error.message : String(error),
      });
      throw error;
    }

    if (result.emptyKinds.length > 0) {
      // Not a failure: a detector CAN legitimately find nothing over a narrow
      // interval. Over the Window it almost certainly means a threshold was
      // tuned into uselessness, which is worth saying out loud rather than
      // leaving as a zero in a table.
      logger.warn("Some detectors produced no Events — check their thresholds", {
        emptyKinds: result.emptyKinds,
        ...payload,
      });
    }

    logger.info("flight_events published", {
      total: result.total,
      elapsedMs: result.elapsedMs,
      perKind: Object.fromEntries(result.stats.map((s) => [s.kind, s.events])),
    });
    return result;
  },
});
