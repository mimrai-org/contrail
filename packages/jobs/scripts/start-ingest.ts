import { runs, tasks } from "@trigger.dev/sdk";
import { ACTIVE_RUN_STATUSES, INGEST_TASK_ID } from "../src/chain";
import type { ingestLive } from "../src/trigger/ingest-live";

// Starts the ingestion chain unless one is already alive (JOBS-01: two
// chains = double credit spend). Requires TRIGGER_SECRET_KEY in the
// environment (bun loads .env/.env.local from this directory automatically).
const force = process.argv.includes("--force");

for await (const run of runs.list({
  taskIdentifier: [INGEST_TASK_ID],
  status: [...ACTIVE_RUN_STATUSES],
  limit: 10,
})) {
  if (force) break;
  console.log(
    `An ingestion chain is already alive: ${run.id} (${run.status}). ` +
      "Not starting another one; use --force only if you know what you are doing.",
  );
  process.exit(0);
}

const handle = await tasks.trigger<typeof ingestLive>(INGEST_TASK_ID, {});
console.log(`Ingest run enqueued: ${handle.id}`);
