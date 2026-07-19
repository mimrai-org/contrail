import { describe, expect, test } from "bun:test";
import {
  ROOT_BUCKET_MS,
  adoptedChainTag,
  chainTag,
  hasChainTag,
  planChainReconciliation,
  rootChainId,
  type ChainRunView,
} from "../src/chain";

function run(
  id: string,
  createdAtMs: number,
  chainId?: string,
): ChainRunView {
  return {
    id,
    createdAt: new Date(createdAtMs),
    tags: chainId ? [chainTag(chainId)] : [],
  };
}

describe("rootChainId", () => {
  const bucketStart =
    Math.floor(1_753_000_000_000 / ROOT_BUCKET_MS) * ROOT_BUCKET_MS;

  test("two entrypoints racing inside the same bucket derive the same id", () => {
    expect(rootChainId(bucketStart)).toBe(
      rootChainId(bucketStart + ROOT_BUCKET_MS - 1),
    );
  });

  test("a later bucket derives a different id (chain can restart)", () => {
    expect(rootChainId(bucketStart)).not.toBe(
      rootChainId(bucketStart + ROOT_BUCKET_MS),
    );
  });
});

describe("planChainReconciliation", () => {
  test("no live runs → unhealthy, nothing to cancel (watchdog starts a root)", () => {
    expect(planChainReconciliation([])).toEqual({
      chains: 0,
      cancelIds: [],
      healthy: false,
    });
  });

  test("a single chain with parent+successor overlap is healthy, no cancels", () => {
    const plan = planChainReconciliation([
      run("run_parent", 1_000, "root-0"),
      run("run_successor", 2_000, "root-0"),
    ]);
    expect(plan).toEqual({ chains: 1, cancelIds: [], healthy: true });
  });

  test("watchdog vs recovery race across a bucket boundary: newer chain is cancelled", () => {
    const plan = planChainReconciliation([
      run("run_established", 1_000, "root-0"),
      run("run_duplicate", 5_000, "root-600000"),
    ]);
    expect(plan.chains).toBe(2);
    expect(plan.cancelIds).toEqual(["run_duplicate"]);
    expect(plan.healthy).toBe(true);
  });

  test("every run of a duplicate chain is cancelled, including its successor", () => {
    const plan = planChainReconciliation([
      run("run_a1", 1_000, "root-0"),
      run("run_b1", 2_000, "root-600000"),
      run("run_b2", 3_000, "root-600000"),
      run("run_a2", 4_000, "root-0"),
    ]);
    expect(plan.cancelIds.sort()).toEqual(["run_b1", "run_b2"]);
  });

  test("untagged runs (manual/pre-tagging) each count as their own chain", () => {
    const plan = planChainReconciliation([
      run("run_legacy", 1_000),
      run("run_manual", 2_000),
    ]);
    expect(plan.chains).toBe(2);
    expect(plan.cancelIds).toEqual(["run_manual"]);
  });

  test("a tagged duplicate loses against an older untagged (established) chain", () => {
    const plan = planChainReconciliation([
      run("run_legacy", 1_000),
      run("run_new_root", 2_000, "root-600000"),
    ]);
    expect(plan.cancelIds).toEqual(["run_new_root"]);
  });

  test("a self-adopted chain's parent+successor handoff is ONE chain, never cancelled", () => {
    // A run started without tags (dashboard Test, legacy deploy) adopts
    // adoptedChainTag(its own id) and passes it to its successor: during the
    // handoff overlap the reconciler must see a single chain.
    const adopted = adoptedChainTag("run_parent");
    const plan = planChainReconciliation([
      { id: "run_parent", createdAt: new Date(1_000), tags: [adopted] },
      { id: "run_successor", createdAt: new Date(2_000), tags: [adopted] },
    ]);
    expect(plan).toEqual({ chains: 1, cancelIds: [], healthy: true });
  });

  test("hasChainTag/adoptedChainTag identify chain membership", () => {
    expect(hasChainTag([])).toBe(false);
    expect(hasChainTag(["user_123"])).toBe(false);
    expect(hasChainTag([adoptedChainTag("run_x")])).toBe(true);
    expect(hasChainTag([chainTag("root-0")])).toBe(true);
    // Deterministic per run id: retries and onFailure derive the same tag.
    expect(adoptedChainTag("run_x")).toBe(adoptedChainTag("run_x"));
  });

  test("same createdAt ties break deterministically by chain key", () => {
    const a = planChainReconciliation([
      run("run_x", 1_000, "root-0"),
      run("run_y", 1_000, "root-600000"),
    ]);
    const b = planChainReconciliation([
      run("run_y", 1_000, "root-600000"),
      run("run_x", 1_000, "root-0"),
    ]);
    expect(a.cancelIds).toEqual(b.cancelIds);
    expect(a.cancelIds).toHaveLength(1);
  });
});
