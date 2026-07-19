import { logger, runs, schedules } from "@trigger.dev/sdk";
import { planChainReconciliation } from "../chain";
import { listActiveChainRuns, startChainRoot } from "../chain-control";

/**
 * Reconciler for the Ingestion chain (JOBS-01/02, STD-01): self-chaining and
 * onFailure do not cover Crashed, System failure, Canceled or maxDuration.
 * Every 5 min it (a) cancels every run that does not belong to the oldest
 * live chain — healing any duplicate root that slipped past the bucketed
 * idempotency key — and (b) starts a new root when no chain is alive.
 * Root creation dedupes server-side on the bucket key, so a watchdog retry
 * or a race with the starter/recovery cannot double the chain.
 */
export const ingestWatchdog = schedules.task({
  id: "ingest-watchdog",
  cron: "*/5 * * * *",
  machine: "micro",
  run: async () => {
    const active = await listActiveChainRuns();
    const plan = planChainReconciliation(active);

    for (const id of plan.cancelIds) {
      logger.warn("Cancelling run of a duplicate chain", { runId: id });
      await runs.cancel(id);
    }

    if (!plan.healthy) {
      logger.warn("Ingestion chain missing; starting a new one");
      const root = await startChainRoot(Date.now());
      return { healthy: false, restartedRun: root.id, chainId: root.chainId };
    }

    logger.info("Ingestion chain alive", {
      runs: active.length,
      chains: plan.chains,
      cancelled: plan.cancelIds.length,
    });
    return { healthy: true, cancelled: plan.cancelIds };
  },
});
