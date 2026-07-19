import { runs } from "@trigger.dev/sdk";
import { listActiveChainRuns } from "../src/chain-control";

// Cancels every live run of the ingestion chain.
const active = await listActiveChainRuns();
for (const run of active) {
  await runs.cancel(run.id);
  console.log(`Cancelled ${run.id}`);
}

if (active.length === 0) {
  console.log("No live ingest run found.");
} else {
  console.log(
    "⚠ The watchdog (ingest-watchdog, every 5 min) will revive the chain " +
      "while it stays active: to truly stop it, deactivate its schedule in " +
      "the dashboard or stop the environment (trigger dev / deploy).",
  );
}
