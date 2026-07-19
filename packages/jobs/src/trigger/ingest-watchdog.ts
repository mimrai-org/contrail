import { idempotencyKeys, logger, runs, schedules } from "@trigger.dev/sdk";
import { ACTIVE_RUN_STATUSES, INGEST_TASK_ID } from "../chain";
import { ingestLive } from "./ingest-live";

/**
 * Reconciler for the Ingestion chain (JOBS-01/02): self-chaining and
 * onFailure do not cover Crashed, System failure, Canceled or maxDuration.
 * Every 5 min it checks whether a live ingest-live run exists; if not, it
 * starts one. Idempotent per cron tick: a watchdog retry cannot duplicate
 * chains.
 */
export const ingestWatchdog = schedules.task({
  id: "ingest-watchdog",
  cron: "*/5 * * * *",
  machine: "micro",
  run: async (payload) => {
    for await (const run of runs.list({
      taskIdentifier: [INGEST_TASK_ID],
      status: [...ACTIVE_RUN_STATUSES],
      limit: 10,
    })) {
      logger.info("Ingestion chain alive", {
        runId: run.id,
        status: run.status,
      });
      return { healthy: true, activeRun: run.id };
    }

    logger.warn("Ingestion chain missing; starting a new one");
    const key = await idempotencyKeys.create(
      `watchdog-${payload.timestamp.getTime()}`,
      { scope: "global" },
    );
    const handle = await ingestLive.trigger({}, { idempotencyKey: key });
    return { healthy: false, restartedRun: handle.id };
  },
});
