/** Identidad de la cadena de Ingestión, compartida por task, watchdog y
 * scripts sin importar código de tasks (evita bundlearlos en los scripts). */

export const INGEST_TASK_ID = "ingest-live";

/** Estados de run "vivos" según el RunStatus del SDK 4.5.4: si existe un run
 * de ingest-live en cualquiera de ellos, la cadena está sana y arrancar otra
 * duplicaría el gasto de créditos (JOBS-01/02). */
export const ACTIVE_RUN_STATUSES = [
  "PENDING_VERSION",
  "QUEUED",
  "DEQUEUED",
  "EXECUTING",
  "WAITING",
  "DELAYED",
] as const;
