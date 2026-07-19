import { runs } from "@trigger.dev/sdk";
import { ACTIVE_RUN_STATUSES, INGEST_TASK_ID } from "../src/chain";

// Chain status: live runs of ingest-live and the watchdog.
for await (const run of runs.list({
  taskIdentifier: [INGEST_TASK_ID, "ingest-watchdog"],
  status: [...ACTIVE_RUN_STATUSES],
  limit: 20,
})) {
  console.log(
    `${run.taskIdentifier}  ${run.id}  ${run.status}  created=${run.createdAt?.toISOString?.() ?? run.createdAt}`,
  );
}
console.log("— end of live runs —");
