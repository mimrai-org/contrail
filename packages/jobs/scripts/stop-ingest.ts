import { runs } from "@trigger.dev/sdk";
import { ACTIVE_RUN_STATUSES, INGEST_TASK_ID } from "../src/chain";

// Cancels every live run of the ingestion chain.
let cancelled = 0;
for await (const run of runs.list({
  taskIdentifier: [INGEST_TASK_ID],
  status: [...ACTIVE_RUN_STATUSES],
  limit: 100,
})) {
  await runs.cancel(run.id);
  console.log(`Cancelled ${run.id} (${run.status})`);
  cancelled++;
}

if (cancelled === 0) {
  console.log("No live ingest run found.");
} else {
  console.log(
    "⚠ The watchdog (ingest-watchdog, every 5 min) will revive the chain " +
      "while it stays active: to truly stop it, deactivate its schedule in " +
      "the dashboard or stop the environment (trigger dev / deploy).",
  );
}
