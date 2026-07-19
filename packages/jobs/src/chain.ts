/** Identity of the Ingestion chain, shared by the task, the watchdog and the
 * scripts without importing task code (keeps tasks out of script bundles). */

export const INGEST_TASK_ID = "ingest-live";

/** "Alive" run states per the SDK 4.5.4 RunStatus enum: if an ingest-live
 * run exists in any of them the chain is healthy, and starting another one
 * would double the OpenSky credit spend (JOBS-01/02). */
export const ACTIVE_RUN_STATUSES = [
  "PENDING_VERSION",
  "QUEUED",
  "DEQUEUED",
  "EXECUTING",
  "WAITING",
  "DELAYED",
] as const;
