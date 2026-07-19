import { planChainReconciliation } from "../src/chain";
import { listActiveChainRuns, startChainRoot } from "../src/chain-control";

// Starts the ingestion chain unless one is already alive (JOBS-01: two
// chains = double credit spend). Root creation dedupes server-side on a
// bucketed global idempotency key, so racing with the watchdog or a
// recovery cannot create a second chain (STD-01); any residual duplicate is
// cancelled by the watchdog within 5 min. Requires TRIGGER_SECRET_KEY in the
// environment (bun loads .env/.env.local from this directory automatically).
const active = await listActiveChainRuns();
const plan = planChainReconciliation(active);

if (plan.healthy) {
  console.log(
    `An ingestion chain is already alive (${active.length} run(s)): ` +
      active.map((run) => run.id).join(", "),
  );
  if (plan.cancelIds.length > 0) {
    console.log(
      `⚠ ${plan.cancelIds.length} run(s) belong to a duplicate chain; ` +
        "the watchdog will cancel them on its next tick.",
    );
  }
  process.exit(0);
}

const root = await startChainRoot(Date.now());
console.log(`Ingest root enqueued: ${root.id} (chain ${root.chainId})`);
console.log(
  "Note: if a chain root was already created in this time bucket, the id " +
    "above is that existing run (server-side idempotent dedupe).",
);
