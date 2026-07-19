import {
  AbortTaskRunError,
  logger,
  metadata,
  schemaTask,
  wait,
} from "@trigger.dev/sdk";
import { z } from "zod";
import { insertStates } from "@repo/db";
import { accountsFromEnv } from "../opensky/accounts";
import { CONUS_BBOX } from "../opensky/bbox";
import { fetchStatesAll } from "../opensky/client";
import { mapStateVectors } from "../opensky/map-states";
import { AccountRotation, type PollOutcome } from "../opensky/rotation";
import { TokenManager } from "../opensky/token-manager";

/** Live Polls por run (~30 min a 45 s); después el run se auto-encadena para
 * que cada run quede acotado y legible en el dashboard. */
const DEFAULT_POLLS_PER_RUN = 40;

/** Errores duros (red, ClickHouse) seguidos que tumban el attempt y dejan
 * que Trigger aplique su retry con backoff. */
const MAX_CONSECUTIVE_HARD_ERRORS = 5;

export const ingestLive = schemaTask({
  id: "ingest-live",
  schema: z.object({
    polls: z.number().int().min(1).max(200).default(DEFAULT_POLLS_PER_RUN),
  }),
  // Nunca dos pollers a la vez: duplicaría el gasto de créditos de OpenSky y
  // las filas en `states`.
  queue: { concurrencyLimit: 1 },
  machine: "micro",
  maxDuration: 600,
  run: async (
    payload,
  ): Promise<{ polls: number; inserted: number; nextRunId: string }> => {
    const accounts = accountsFromEnv();
    if (accounts.length === 0) {
      throw new AbortTaskRunError(
        "Sin credenciales de OpenSky: define OPENSKY_CLIENT_ID/OPENSKY_CLIENT_SECRET (y _2) en el entorno",
      );
    }
    const managers = accounts.map((account) => new TokenManager(account));
    const rotation = new AccountRotation({ accountCount: accounts.length });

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
          const inserted = await pollOnce(manager, rotation, index);
          if (inserted !== null) insertedTotal += inserted;
          hardErrors = 0;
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

    // Siguiente eslabón de la cadena; concurrencyLimit 1 serializa por si acaso.
    const next = await ingestLive.trigger({ polls: payload.polls });
    return { polls: payload.polls, inserted: insertedTotal, nextRunId: next.id };
  },
  onFailure: async ({ payload, error }) => {
    // Config rota (AbortTaskRunError) no se reencadena: sería un crash-loop.
    const aborted =
      error instanceof AbortTaskRunError ||
      (error instanceof Error && error.name === "AbortTaskRunError");
    if (aborted) return;
    logger.warn("Run de ingesta fallido; se reencadena en 5 min");
    await ingestLive.trigger({ polls: payload.polls }, { delay: "5m" });
  },
});

/** Un Live Poll completo: token → /states/all → mapeo → INSERT. Devuelve las
 * filas insertadas, o null si el poll no produjo datos (rate limit, 403...). */
async function pollOnce(
  manager: TokenManager,
  rotation: AccountRotation,
  index: number,
): Promise<number | null> {
  let result = await fetchStatesAll(await manager.getToken(), CONUS_BBOX);
  if (result.kind === "unauthorized") {
    // Token caducado antes de tiempo: refresh y un único reintento.
    manager.invalidate();
    result = await fetchStatesAll(await manager.getToken(), CONUS_BBOX);
  }

  const outcome = toOutcome(result);
  if (outcome) rotation.report(index, outcome, Date.now());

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
    case "http_error": // 5xx de OpenSky: ni penaliza ni resetea la cuenta
      return null;
  }
}
