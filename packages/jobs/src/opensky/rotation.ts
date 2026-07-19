export type PollOutcome =
  | { kind: "ok" }
  | { kind: "rate_limited"; retryAfterS: number | null }
  | { kind: "forbidden" };

export interface RotationOptions {
  accountCount: number;
  /** Cadencia con ≥2 cuentas sanas (ADR-0005: 45 s). */
  baseCadenceS?: number;
  /** Cadencia con una sola cuenta disponible (ADR-0005: 90 s). */
  degradedCadenceS?: number;
  /** Fallos consecutivos que apartan una cuenta. */
  failuresToDisable?: number;
  /** Cuánto queda apartada una cuenta al superar el umbral. */
  disableMs?: number;
  /** Espera si un 429 no trae X-Rate-Limit-Retry-After-Seconds. */
  rateLimitFallbackS?: number;
}

interface AccountHealth {
  consecutiveFailures: number;
  disabledUntilMs: number;
}

/** Estado serializable (sin secretos) que viaja en el payload del run
 * sucesor para que Retry-After, fallos y round-robin sobrevivan al
 * autoencadenado (JOBS-04). */
export interface RotationState {
  roundRobin: number;
  accounts: AccountHealth[];
}

/**
 * Política de rotación y degradación de ADR-0005, pura y determinista: el
 * reloj entra siempre por parámetro. Round-robin entre las cuentas sanas;
 * un 429 aparta la cuenta lo que diga Retry-After; fallos sostenidos
 * (429/403) la apartan un periodo largo. La cadencia se degrada a 90 s con
 * una sola cuenta y, sin ninguna, indica cuánto esperar hasta la primera
 * reactivación.
 */
export class AccountRotation {
  private readonly baseCadenceS: number;
  private readonly degradedCadenceS: number;
  private readonly failuresToDisable: number;
  private readonly disableMs: number;
  private readonly rateLimitFallbackS: number;
  private readonly health: AccountHealth[];
  private roundRobin = 0;

  constructor(options: RotationOptions, state?: RotationState) {
    this.baseCadenceS = options.baseCadenceS ?? 45;
    this.degradedCadenceS = options.degradedCadenceS ?? 90;
    this.failuresToDisable = options.failuresToDisable ?? 3;
    this.disableMs = options.disableMs ?? 15 * 60_000;
    this.rateLimitFallbackS = options.rateLimitFallbackS ?? 30 * 60;
    // Un snapshot de otro número de cuentas viene de una config anterior:
    // se descarta y se parte de cuentas sanas.
    const restored =
      state && state.accounts.length === options.accountCount ? state : null;
    this.health = restored
      ? restored.accounts.map((account) => ({ ...account }))
      : Array.from({ length: options.accountCount }, () => ({
          consecutiveFailures: 0,
          disabledUntilMs: 0,
        }));
    this.roundRobin = restored?.roundRobin ?? 0;
  }

  snapshot(): RotationState {
    return {
      roundRobin: this.roundRobin,
      accounts: this.health.map((account) => ({ ...account })),
    };
  }

  /** Índice de la siguiente cuenta a usar, o null si ninguna está disponible. */
  next(nowMs: number): number | null {
    const enabled = this.enabledIndices(nowMs);
    if (enabled.length === 0) return null;
    const pick = enabled[this.roundRobin % enabled.length]!;
    this.roundRobin += 1;
    return pick;
  }

  report(index: number, outcome: PollOutcome, nowMs: number): void {
    const account = this.health[index];
    if (!account) return;
    if (outcome.kind === "ok") {
      account.consecutiveFailures = 0;
      return;
    }
    account.consecutiveFailures += 1;
    if (outcome.kind === "rate_limited") {
      const retryAfterS = outcome.retryAfterS ?? this.rateLimitFallbackS;
      account.disabledUntilMs = Math.max(
        account.disabledUntilMs,
        nowMs + retryAfterS * 1000,
      );
    }
    if (account.consecutiveFailures >= this.failuresToDisable) {
      account.disabledUntilMs = Math.max(
        account.disabledUntilMs,
        nowMs + this.disableMs,
      );
    }
  }

  /** Segundos a esperar hasta el siguiente Live Poll. */
  cadenceSeconds(nowMs: number): number {
    const enabled = this.enabledIndices(nowMs);
    if (enabled.length >= 2) return this.baseCadenceS;
    if (enabled.length === 1) return this.degradedCadenceS;
    const soonest = Math.min(...this.health.map((a) => a.disabledUntilMs));
    const untilS = Math.ceil((soonest - nowMs) / 1000);
    return Math.max(this.degradedCadenceS, untilS);
  }

  private enabledIndices(nowMs: number): number[] {
    return this.health
      .map((account, index) => ({ account, index }))
      .filter(({ account }) => account.disabledUntilMs <= nowMs)
      .map(({ index }) => index);
  }
}
