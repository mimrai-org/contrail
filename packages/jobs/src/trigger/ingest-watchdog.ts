import { idempotencyKeys, logger, runs, schedules } from "@trigger.dev/sdk";
import { ACTIVE_RUN_STATUSES, INGEST_TASK_ID } from "../chain";
import { ingestLive } from "./ingest-live";

/**
 * Reconciliador de la cadena de Ingestión (JOBS-01/02): el autoencadenado y
 * onFailure no cubren Crashed, System failure, Canceled ni maxDuration. Cada
 * 5 min comprueba si existe un run vivo de ingest-live; si no, arranca uno.
 * Idempotente por tick de cron: un retry del watchdog no duplica cadenas.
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
      logger.info("Cadena de ingesta viva", {
        runId: run.id,
        status: run.status,
      });
      return { healthy: true, activeRun: run.id };
    }

    logger.warn("Cadena de ingesta ausente; arrancando una nueva");
    const key = await idempotencyKeys.create(
      `watchdog-${payload.timestamp.getTime()}`,
      { scope: "global" },
    );
    const handle = await ingestLive.trigger({}, { idempotencyKey: key });
    return { healthy: false, restartedRun: handle.id };
  },
});
