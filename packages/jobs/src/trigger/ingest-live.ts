import {
  AbortTaskRunError,
  idempotencyKeys,
  logger,
  metadata,
  schemaTask,
  tags,
  wait,
} from "@trigger.dev/sdk";
import { z } from "zod";
import { insertStates } from "@repo/db";
import { INGEST_TASK_ID, adoptedChainTag, hasChainTag } from "../chain";
import { accountsFromEnv } from "../opensky/accounts";
import { CONUS_BBOX } from "../opensky/bbox";
import { fetchStatesAll } from "../opensky/client";
import { mapStateVectors } from "../opensky/map-states";
import {
  AccountRotation,
  rotationStateSchema,
  type PollOutcome,
} from "../opensky/rotation";
import { OAuthCredentialError, TokenManager } from "../opensky/token-manager";

/** Live Polls per run (~40 min at 60 s); the run then self-chains so each
 * run stays bounded and readable in the dashboard. */
const DEFAULT_POLLS_PER_RUN = 40;

/** Consecutive hard errors (network exhausted, protocol, ClickHouse) that
 * fail the attempt and let Trigger apply its retry with backoff. */
const MAX_CONSECUTIVE_HARD_ERRORS = 5;

/** Chain tags for the successor/recovery of this run. A run started without
 * a chain tag (dashboard Test, legacy pre-tagging deploy) adopts one derived
 * from its own id — otherwise the reconciler would see its parent+successor
 * handoff as two single-run chains and cancel the healthy successor. */
function chainTagsOf(run: { id: string; tags: string[] }): string[] {
  return hasChainTag(run.tags)
    ? [...run.tags]
    : [...run.tags, adoptedChainTag(run.id)];
}

/** Latest rotation snapshot for THIS run: written before every wait and
 * before failing an attempt, so retries and onFailure recover Retry-After,
 * failure counters and the round-robin position instead of resetting to the
 * payload the run was originally triggered with (STD-07/SPEC-02). */
function checkpointRotation(rotation: AccountRotation): Promise<void> {
  metadata.set("rotation", rotation.snapshot());
  return metadata.flush();
}

function restoredRotation(payloadRotation?: z.infer<typeof rotationStateSchema>) {
  const checkpoint = rotationStateSchema.safeParse(metadata.get("rotation"));
  return checkpoint.success ? checkpoint.data : payloadRotation;
}

export const ingestLive = schemaTask({
  id: INGEST_TASK_ID,
  schema: z.object({
    polls: z.number().int().min(1).max(200).default(DEFAULT_POLLS_PER_RUN),
    /** Rotation state inherited from the previous run (JOBS-04): Retry-After,
     * per-account failures and the round-robin position cross the chaining. */
    rotation: rotationStateSchema.optional(),
  }),
  // The queue serializes active execution but releases its slot during waits
  // (checkpoint) — it is NOT a singleton. Logical chain uniqueness comes from
  // the bucketed root idempotency key + chain tags + the reconciling
  // watchdog (see src/chain.ts, STD-01).
  queue: { concurrencyLimit: 1 },
  machine: "micro",
  maxDuration: 600,
  run: async (
    payload,
    { ctx, signal },
  ): Promise<{ polls: number; inserted: number; nextRunId: string }> => {
    let accounts;
    try {
      accounts = accountsFromEnv();
    } catch (error) {
      // Broken config: no retries and no recovery (see onFailure).
      throw new AbortTaskRunError(
        error instanceof Error ? error.message : String(error),
      );
    }
    if (accounts.length === 0) {
      throw new AbortTaskRunError(
        "No OpenSky credentials: set OPENSKY_CLIENT_ID/OPENSKY_CLIENT_SECRET (and _2) in the environment",
      );
    }
    const managers = accounts.map((account) => new TokenManager(account));
    // An attempt retry re-runs with the ORIGINAL payload; the metadata
    // checkpoint (when present) is always fresher (SPEC-02).
    const rotation = new AccountRotation(
      { accountCount: accounts.length },
      restoredRotation(payload.rotation),
    );

    // Self-adopt a chain tag when triggered without one, so the reconciler
    // sees this run and its successor as ONE chain (idempotent on retries:
    // the tag derives from the run id).
    const chainTags = chainTagsOf(ctx.run);
    if (!hasChainTag(ctx.run.tags)) {
      await tags.add(adoptedChainTag(ctx.run.id));
    }

    let insertedTotal = 0;
    let hardErrors = 0;

    for (let poll = 1; poll <= payload.polls; poll++) {
      const nowMs = Date.now();
      const index = rotation.next(nowMs);

      if (index === null) {
        logger.warn("No OpenSky account available; waiting", {
          cadenceS: rotation.cadenceSeconds(nowMs),
        });
      } else {
        const manager = managers[index]!;
        try {
          const inserted = await pollOnce(manager, rotation, index, signal);
          if (inserted !== null) {
            insertedTotal += inserted;
            // Only a poll with DATA proves the whole pipeline works: an
            // empty or fully-discarded poll must not reset the circuit
            // (JOBS-03/SPEC-03).
            if (inserted > 0) hardErrors = 0;
          }
        } catch (error) {
          hardErrors += 1;
          logger.error("Live Poll failed with a hard error", {
            account: manager.account.label,
            consecutive: hardErrors,
            error: error instanceof Error ? error.message : String(error),
          });
          if (hardErrors >= MAX_CONSECUTIVE_HARD_ERRORS) {
            await checkpointRotation(rotation);
            throw error;
          }
        }
      }

      metadata
        .set("polls_done", poll)
        .set("inserted_total", insertedTotal)
        .set("accounts", accounts.length);
      await checkpointRotation(rotation);

      await wait.for({ seconds: rotation.cadenceSeconds(Date.now()) });
    }

    // Next link in the chain: idempotent per run so an attempt retry can
    // never create a second successor (JOBS-06), inheriting the rotation and
    // the chain tag (STD-01).
    const successorKey = await idempotencyKeys.create(`succ-${ctx.run.id}`, {
      scope: "global",
    });
    const next = await ingestLive.trigger(
      { polls: payload.polls, rotation: rotation.snapshot() },
      { idempotencyKey: successorKey, tags: chainTags },
    );
    return { polls: payload.polls, inserted: insertedTotal, nextRunId: next.id };
  },
  onFailure: async ({ payload, error, ctx }) => {
    // Broken config (AbortTaskRunError) is not re-chained: that would be a
    // crash-loop. Note this hook does NOT cover Crashed/System failure/
    // Canceled/maxDuration — the watchdog rescues those states (JOBS-02).
    const aborted =
      error instanceof AbortTaskRunError ||
      (error instanceof Error && error.name === "AbortTaskRunError");
    if (aborted) return;
    logger.warn("Ingest run failed; re-chaining in 5 min");
    const recoveryKey = await idempotencyKeys.create(`recover-${ctx.run.id}`, {
      scope: "global",
    });
    await ingestLive.trigger(
      // The metadata checkpoint survives failed attempts; payload.rotation
      // is only the state the run STARTED with (SPEC-02). chainTagsOf
      // re-derives the same adopted tag the run added to itself, keeping the
      // recovery in the same chain.
      { polls: payload.polls, rotation: restoredRotation(payload.rotation) },
      { delay: "5m", idempotencyKey: recoveryKey, tags: chainTagsOf(ctx.run) },
    );
  },
});

/** Token for a poll, or null when the credential itself was rejected — that
 * outcome feeds the account-health policy instead of the global circuit, so
 * a broken credential stops being selected (STD-07). */
async function credentialToken(
  manager: TokenManager,
  rotation: AccountRotation,
  index: number,
  signal: AbortSignal,
): Promise<string | null> {
  try {
    return await manager.getToken(signal);
  } catch (error) {
    if (error instanceof OAuthCredentialError) {
      rotation.report(index, { kind: "forbidden" }, Date.now());
      logger.warn("OAuth credential rejected; penalizing account", {
        account: manager.account.label,
        status: error.status,
      });
      return null;
    }
    throw error;
  }
}

/** One full Live Poll: token → /states/all → mapping → INSERT. Returns the
 * inserted row count, or null when the poll produced no data (rate limit,
 * 403, rejected credential...). Throws on hard errors: network exhausted,
 * 5xx after retries, broken protocol, ClickHouse failure — the loop counts
 * those against the global circuit. */
async function pollOnce(
  manager: TokenManager,
  rotation: AccountRotation,
  index: number,
  signal: AbortSignal,
): Promise<number | null> {
  const token = await credentialToken(manager, rotation, index, signal);
  if (token === null) return null;
  let result = await fetchStatesAll(token, CONUS_BBOX, { signal });
  if (result.kind === "unauthorized") {
    // Token expired early: refresh and retry exactly once.
    manager.invalidate();
    const fresh = await credentialToken(manager, rotation, index, signal);
    if (fresh === null) return null;
    result = await fetchStatesAll(fresh, CONUS_BBOX, { signal });
  }

  const outcome = toOutcome(result);
  if (outcome) rotation.report(index, outcome, Date.now());

  if (result.kind === "http_error") {
    // fetchWithRetry already exhausted its backoff on 5xx: this is a hard
    // error, not a successful "no data" poll (JOBS-03).
    throw new Error(
      `OpenSky responded HTTP ${result.status} after exhausting retries`,
    );
  }
  if (result.kind !== "ok") {
    logger.warn("Live Poll returned no data", {
      account: manager.account.label,
      result,
    });
    return null;
  }

  const { rows, withoutPosition, invalid } = mapStateVectors(
    result.time,
    result.states,
  );
  if (invalid > 0) {
    logger.warn("Discarded State Vectors violating the positional contract", {
      invalid,
    });
  }
  await insertStates(rows);
  logger.info("Live Poll inserted", {
    account: manager.account.label,
    aircraft: rows.length,
    withoutPosition,
    invalid,
    ts: result.time,
    creditsRemaining: result.creditsRemaining,
  });
  return rows.length;
}

function toOutcome(
  result: Awaited<ReturnType<typeof fetchStatesAll>>,
): PollOutcome | null {
  switch (result.kind) {
    case "ok":
      return { kind: "ok" };
    case "rate_limited":
      return { kind: "rate_limited", retryAfterS: result.retryAfterS };
    case "unauthorized": // persistent after the refresh → bad credential
    case "forbidden":
      return { kind: "forbidden" };
    case "http_error": // exhausted 5xx: systemic, neither penalizes nor resets the account
      return null;
  }
}
