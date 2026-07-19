import { runs, tasks } from "@trigger.dev/sdk";
import { ACTIVE_RUN_STATUSES, INGEST_TASK_ID } from "../src/chain";
import type { ingestLive } from "../src/trigger/ingest-live";

// Arranca la cadena de ingesta si no hay ya una viva (JOBS-01: dos cadenas =
// doble gasto de créditos). Requiere TRIGGER_SECRET_KEY en el entorno (bun
// carga .env/.env.local de este directorio automáticamente).
const force = process.argv.includes("--force");

for await (const run of runs.list({
  taskIdentifier: [INGEST_TASK_ID],
  status: [...ACTIVE_RUN_STATUSES],
  limit: 10,
})) {
  if (force) break;
  console.log(
    `Ya hay una cadena de ingesta viva: ${run.id} (${run.status}). ` +
      "No se arranca otra; usa --force solo si sabes lo que haces.",
  );
  process.exit(0);
}

const handle = await tasks.trigger<typeof ingestLive>(INGEST_TASK_ID, {});
console.log(`Run de ingesta encolado: ${handle.id}`);
