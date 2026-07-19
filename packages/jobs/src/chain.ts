/** Identity and uniqueness policy of the Ingestion chain, shared by the task,
 * the watchdog and the scripts without importing task code (keeps tasks out of
 * script bundles).
 *
 * Uniqueness design (JOBS-01 / STD-01): `queue.concurrencyLimit: 1` only
 * serializes active compute — waits checkpoint and release the slot — so the
 * chain is NOT a singleton by queueing alone. Two layers close the TOCTOU
 * race between starter, watchdog and onFailure recovery:
 *
 * 1. Atomic dedupe at creation: every entrypoint that can create a chain ROOT
 *    triggers with the same global idempotency key for the current time
 *    bucket (`ingest-root-<bucket>`). The Trigger.dev server deduplicates
 *    concurrent triggers with the same key, so two racing entrypoints inside
 *    a bucket get the SAME run instead of two roots.
 * 2. Reconciliation: every run carries a `chain:<id>` tag (successors and
 *    recoveries propagate it). The watchdog groups live runs by chain tag and
 *    cancels every run that does not belong to the oldest chain, healing the
 *    residual race across a bucket boundary within one cron tick (≤5 min).
 */

export const INGEST_TASK_ID = "ingest-live";

/** "Alive" run states per the SDK 4.5.4 RunStatus enum: if an ingest-live
 * run exists in any of them the chain is healthy, and starting another one
 * would double the OpenSky credit spend (JOBS-01/02). */
export const ACTIVE_RUN_STATUSES = [
  "PENDING_VERSION",
  "QUEUED",
  "DEQUEUED",
  "EXECUTING",
  "WAITING",
  "DELAYED",
] as const;

/** Window in which every root-creating entrypoint maps to the same
 * idempotency key. Larger = wider atomic dedupe but a longer worst-case gap
 * when a chain dies right after a root already finished in the same bucket
 * (the key then points at a finished run until the bucket rolls over). */
export const ROOT_BUCKET_MS = 10 * 60_000;

/** The key only needs to outlive its bucket; the bucket in the key itself
 * prevents cross-bucket collisions. */
export const ROOT_KEY_TTL = "15m";

const CHAIN_TAG_PREFIX = "chain:";

/** Deterministic chain id for the current time bucket. Two entrypoints
 * racing inside the same bucket derive the same id (and the same idempotency
 * key), which is what makes root creation atomic server-side. */
export function rootChainId(nowMs: number): string {
  return `root-${Math.floor(nowMs / ROOT_BUCKET_MS) * ROOT_BUCKET_MS}`;
}

export function chainTag(chainId: string): string {
  return `${CHAIN_TAG_PREFIX}${chainId}`;
}

export function hasChainTag(tags: readonly string[]): boolean {
  return tags.some((tag) => tag.startsWith(CHAIN_TAG_PREFIX));
}

/** Chain tag a run ADOPTS when it was started without one (dashboard Test,
 * legacy pre-tagging deploy): derived from the run's own id so parent and
 * successor of such a chain share one chain key and the reconciler can never
 * cancel the healthy successor during the handoff overlap. Deterministic per
 * run, so retries and the onFailure hook derive the same tag. */
export function adoptedChainTag(runId: string): string {
  return chainTag(`adopted-${runId}`);
}

/** Minimal view of a live run that the reconciliation policy needs. */
export interface ChainRunView {
  id: string;
  createdAt: Date;
  tags: readonly string[];
}

export interface ReconciliationPlan {
  /** Distinct chains observed among live runs. */
  chains: number;
  /** Runs belonging to every chain other than the surviving one. */
  cancelIds: string[];
  /** True when exactly one chain remains after applying cancelIds. */
  healthy: boolean;
}

/** Chain a run belongs to. Runs without a chain tag (manual dashboard
 * triggers, runs started before tagging existed) each count as their own
 * chain, keyed by run id, so duplicates among them are still detected. */
function chainKeyOf(run: ChainRunView): string {
  return (
    run.tags.find((tag) => tag.startsWith(CHAIN_TAG_PREFIX)) ??
    `untagged:${run.id}`
  );
}

/**
 * Pure reconciliation policy (STD-01): keep the chain that contains the
 * oldest live run — it is the established chain; younger chains can only be
 * race duplicates — and cancel every run of the others. A chain's
 * parent+successor overlap (two runs, same tag) is normal and never cancelled.
 */
export function planChainReconciliation(
  runs: readonly ChainRunView[],
): ReconciliationPlan {
  const chains = new Map<string, ChainRunView[]>();
  for (const run of runs) {
    const key = chainKeyOf(run);
    const members = chains.get(key);
    if (members) members.push(run);
    else chains.set(key, [run]);
  }
  if (chains.size === 0) return { chains: 0, cancelIds: [], healthy: false };

  let survivor: string | null = null;
  let survivorOldest = Infinity;
  for (const [key, members] of chains) {
    const oldest = Math.min(...members.map((run) => run.createdAt.getTime()));
    // Tie-break by key so the decision is deterministic across observers.
    if (
      oldest < survivorOldest ||
      (oldest === survivorOldest && (survivor === null || key < survivor))
    ) {
      survivor = key;
      survivorOldest = oldest;
    }
  }

  const cancelIds: string[] = [];
  for (const [key, members] of chains) {
    if (key === survivor) continue;
    for (const run of members) cancelIds.push(run.id);
  }
  return { chains: chains.size, cancelIds, healthy: true };
}
