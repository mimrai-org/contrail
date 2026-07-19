import {
  AbortTaskRunError,
  idempotencyKeys,
  logger,
  metadata,
  schemaTask,
  wait,
} from "@trigger.dev/sdk";
import { z } from "zod";
import { insertStates } from "@repo/db";
import { INGEST_TASK_ID } from "../chain";
import { accountsFromEnv } from "../opensky/accounts";
import { CONUS_BBOX } from "../opensky/bbox";
import { fetchStatesAll } from "../opensky/client";
import { mapStateVectors } from "../opensky/map-states";
import { AccountRotation, type PollOutcome } from "../opensky/rotation";
import { TokenManager } from "../opensky/token-manager";

/** Live Polls per run (~30 min at 45 s); the run then self-chains so each
 * run stays bounded and readable in the dashboard. */
const DEFAULT_POLLS_PER_RUN = 40;

/** Consecutive hard errors (network exhausted, protocol, ClickHouse) that
 * fail the attempt and let Trigger apply its retry with backoff. */
const MAX_CONSECUTIVE_HARD_ERRORS = 5;

const rotationStateSchema = z.object({
  roundRobin: z.number().int().min(0),
  accounts: z.array(
    z.object({
      consecutiveFailures: z.number().int().min(0),
      disabledUntilMs: z.number().min(0),
    }),
  ),
});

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
  // idempotency keys + the reconciling watchdog (JOBS-01).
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
    const rotation = new AccountRotation(
      { accountCount: accounts.length },
      payload.rotation,
    );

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
            // Only a poll with data proves the whole pipeline works; a
            // 429/403 does not reset the circuit (JOBS-03).
            hardErrors = 0;
          }
        } catch (error) {
          hardErrors += 1;
          logger.error("Live Poll failed with a hard error", {
            account: manager.account.label,
            consecutive: hardErrors,
            error: error instanceof Error ? error.message : String(error),
          });
          if (hardErrors >= MAX_CONSECUTIVE_HARD_ERRORS) throw error;
        }
      }

      metadata
        .set("polls_done", poll)
        .set("inserted_total", insertedTotal)
        .set("accounts", accounts.length);

      await wait.for({ seconds: rotation.cadenceSeconds(Date.now()) });
    }

    // Next link in the chain: idempotent per run so an attempt retry can
    // never create a second successor (JOBS-06), inheriting the rotation.
    const successorKey = await idempotencyKeys.create(`succ-${ctx.run.id}`, {
      scope: "global",
    });
    const next = await ingestLive.trigger(
      { polls: payload.polls, rotation: rotation.snapshot() },
      { idempotencyKey: successorKey },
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
      { polls: payload.polls, rotation: payload.rotation },
      { delay: "5m", idempotencyKey: recoveryKey },
    );
  },
});

/** One full Live Poll: token → /states/all → mapping → INSERT. Returns the
 * inserted row count, or null when the poll produced no data (rate limit,
 * 403...). Throws on hard errors: network exhausted, 5xx after retries,
 * broken protocol, ClickHouse failure — the loop counts those against the
 * global circuit. */
async function pollOnce(
  manager: TokenManager,
  rotation: AccountRotation,
  index: number,
  signal: AbortSignal,
): Promise<number | null> {
  let result = await fetchStatesAll(await manager.getToken(signal), CONUS_BBOX, {
    signal,
  });
  if (result.kind === "unauthorized") {
    // Token expired early: refresh and retry exactly once.
    manager.invalidate();
    result = await fetchStatesAll(await manager.getToken(signal), CONUS_BBOX, {
      signal,
    });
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

  const rows = mapStateVectors(result.time, result.states);
  await insertStates(rows);
  logger.info("Live Poll inserted", {
    account: manager.account.label,
    aircraft: rows.length,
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
