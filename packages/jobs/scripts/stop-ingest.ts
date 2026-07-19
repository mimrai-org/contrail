import { runs } from "@trigger.dev/sdk";
import { ACTIVE_RUN_STATUSES, INGEST_TASK_ID } from "../src/chain";

// Cancela todos los runs vivos de la cadena de ingesta.
let cancelled = 0;
for await (const run of runs.list({
  taskIdentifier: [INGEST_TASK_ID],
  status: [...ACTIVE_RUN_STATUSES],
  limit: 100,
})) {
  await runs.cancel(run.id);
  console.log(`Cancelado ${run.id} (${run.status})`);
  cancelled++;
}

if (cancelled === 0) {
  console.log("No había ningún run de ingesta vivo.");
} else {
  console.log(
    "⚠ El watchdog (ingest-watchdog, cada 5 min) reanimará la cadena mientras " +
      "siga activo: para pararla de verdad, desactiva su schedule en el " +
      "dashboard o para el entorno (trigger dev / deploy).",
  );
}
