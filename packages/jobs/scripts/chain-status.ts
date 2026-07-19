import { runs } from "@trigger.dev/sdk";
import { ACTIVE_RUN_STATUSES, INGEST_TASK_ID } from "../src/chain";

// Estado de la cadena: runs vivos de ingest-live y del watchdog.
for await (const run of runs.list({
  taskIdentifier: [INGEST_TASK_ID, "ingest-watchdog"],
  status: [...ACTIVE_RUN_STATUSES],
  limit: 20,
})) {
  console.log(
    `${run.taskIdentifier}  ${run.id}  ${run.status}  creado=${run.createdAt?.toISOString?.() ?? run.createdAt}`,
  );
}
console.log("— fin de runs vivos —");
