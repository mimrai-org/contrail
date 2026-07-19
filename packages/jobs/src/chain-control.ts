import { idempotencyKeys, runs, tasks } from "@trigger.dev/sdk";
import type { ingestLive } from "./trigger/ingest-live";
import {
  ACTIVE_RUN_STATUSES,
  INGEST_TASK_ID,
  ROOT_KEY_TTL,
  chainTag,
  rootChainId,
  type ChainRunView,
} from "./chain";

/** I/O side of the chain uniqueness policy (see chain.ts). Shared by the
 * watchdog task and the operational scripts; triggers by task id with a type
 * import so task code never leaks into script bundles. */

export async function listActiveChainRuns(): Promise<ChainRunView[]> {
  const active: ChainRunView[] = [];
  for await (const run of runs.list({
    taskIdentifier: [INGEST_TASK_ID],
    status: [...ACTIVE_RUN_STATUSES],
    limit: 100,
  })) {
    active.push({ id: run.id, createdAt: run.createdAt, tags: run.tags });
  }
  return active;
}

/**
 * Creates a chain root with server-side atomic dedupe: every caller inside
 * the same time bucket resolves to the same global idempotency key, so
 * concurrent starters/watchdog/recovery cannot create two roots (STD-01).
 * Returns the run handle — possibly an already-existing LIVE run when
 * deduped.
 *
 * Successful and CANCELED runs retain their idempotency key (idempotency.mdx),
 * so a dedupe can hand back a finished run — e.g. stop-ingest cancelled a
 * root created earlier in the same bucket — and nothing would actually
 * start. That case is detected by inspecting the returned run's status; the
 * key is then reset and the trigger repeated once. (Two callers racing this
 * reset can still create two roots; the reconciling watchdog cancels the
 * extra within one tick.)
 */
export async function startChainRoot(
  nowMs: number,
): Promise<{ id: string; chainId: string }> {
  const chainId = rootChainId(nowMs);
  const idempotencyKey = await idempotencyKeys.create(`ingest-${chainId}`, {
    scope: "global",
  });
  const options = {
    idempotencyKey,
    idempotencyKeyTTL: ROOT_KEY_TTL,
    tags: [chainTag(chainId)],
  };
  let handle = await tasks.trigger<typeof ingestLive>(
    INGEST_TASK_ID,
    {},
    options,
  );
  const existing = await runs.retrieve(handle.id);
  if (!(ACTIVE_RUN_STATUSES as readonly string[]).includes(existing.status)) {
    await idempotencyKeys.reset(INGEST_TASK_ID, idempotencyKey);
    handle = await tasks.trigger<typeof ingestLive>(INGEST_TASK_ID, {}, options);
  }
  return { id: handle.id, chainId };
}
