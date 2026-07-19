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

/** Live Polls por run (~30 min a 45 s); después el run se auto-encadena para
 * que cada run quede acotado y legible en el dashboard. */
const DEFAULT_POLLS_PER_RUN = 40;

/** Errores duros (red agotada, protocolo, ClickHouse) seguidos que tumban el
 * attempt y dejan que Trigger aplique su retry con backoff. */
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
    /** Estado de rotación heredado del run anterior (JOBS-04): Retry-After,
     * fallos por cuenta y posición del round-robin cruzan el encadenado. */
    rotation: rotationStateSchema.optional(),
  }),
  // La queue serializa la ejecución activa, pero libera el slot durante los
  // waits (checkpoint) — NO es un singleton. La unicidad lógica de la cadena
  // la garantizan las idempotency keys + el watchdog reconciliador (JOBS-01).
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
      // Config rota: sin retries y sin recovery (ver onFailure).
      throw new AbortTaskRunError(
        error instanceof Error ? error.message : String(error),
      );
    }
    if (accounts.length === 0) {
      throw new AbortTaskRunError(
        "Sin credenciales de OpenSky: define OPENSKY_CLIENT_ID/OPENSKY_CLIENT_SECRET (y _2) en el entorno",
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
        logger.warn("Sin cuentas de OpenSky disponibles; esperando", {
          cadenceS: rotation.cadenceSeconds(nowMs),
        });
      } else {
        const manager = managers[index]!;
        try {
          const inserted = await pollOnce(manager, rotation, index, signal);
          if (inserted !== null) {
            insertedTotal += inserted;
            // Solo un poll con datos demuestra que el sistema completo
            // funciona; un 429/403 no resetea el circuito (JOBS-03).
            hardErrors = 0;
          }
        } catch (error) {
          hardErrors += 1;
          logger.error("Live Poll falló con error duro", {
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

    // Siguiente eslabón: idempotente por run para que un retry del attempt no
    // pueda crear un segundo sucesor (JOBS-06), heredando la rotación.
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
    // Config rota (AbortTaskRunError) no se reencadena: sería un crash-loop.
    // Ojo: este hook NO cubre Crashed/System failure/Canceled/maxDuration —
    // de esos estados rescata el watchdog (JOBS-02).
    const aborted =
      error instanceof AbortTaskRunError ||
      (error instanceof Error && error.name === "AbortTaskRunError");
    if (aborted) return;
    logger.warn("Run de ingesta fallido; se reencadena en 5 min");
    const recoveryKey = await idempotencyKeys.create(`recover-${ctx.run.id}`, {
      scope: "global",
    });
    await ingestLive.trigger(
      { polls: payload.polls, rotation: payload.rotation },
      { delay: "5m", idempotencyKey: recoveryKey },
    );
  },
});

/** Un Live Poll completo: token → /states/all → mapeo → INSERT. Devuelve las
 * filas insertadas, o null si el poll no produjo datos (rate limit, 403...).
 * Lanza en errores duros: red agotada, 5xx tras reintentos, protocolo roto,
 * fallo de ClickHouse — el loop los cuenta hacia el circuito global. */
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
    // Token caducado antes de tiempo: refresh y un único reintento.
    manager.invalidate();
    result = await fetchStatesAll(await manager.getToken(signal), CONUS_BBOX, {
      signal,
    });
  }

  const outcome = toOutcome(result);
  if (outcome) rotation.report(index, outcome, Date.now());

  if (result.kind === "http_error") {
    // fetchWithRetry ya agotó backoff con 5xx: esto es un error duro, no un
    // poll "sin datos" exitoso (JOBS-03).
    throw new Error(
      `OpenSky respondió HTTP ${result.status} tras agotar los reintentos`,
    );
  }
  if (result.kind !== "ok") {
    logger.warn("Live Poll sin datos", {
      account: manager.account.label,
      result,
    });
    return null;
  }

  const rows = mapStateVectors(result.time, result.states);
  await insertStates(rows);
  logger.info("Live Poll insertado", {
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
    case "unauthorized": // persistente tras el refresh → credencial mala
    case "forbidden":
      return { kind: "forbidden" };
    case "http_error": // 5xx agotado: sistémico, ni penaliza ni resetea la cuenta
      return null;
  }
}
