import { z } from "zod";

export type PollOutcome =
  | { kind: "ok" }
  | { kind: "rate_limited"; retryAfterS: number | null }
  | { kind: "forbidden" };

export interface RotationOptions {
  accountCount: number;
  /** Cadence with ≥2 healthy accounts (ADR-0005: 60 s). */
  baseCadenceS?: number;
  /** Cadence with a single available account (ADR-0005: 120 s). */
  degradedCadenceS?: number;
  /** Consecutive failures that put an account aside. */
  failuresToDisable?: number;
  /** How long an account stays aside after crossing the threshold. */
  disableMs?: number;
  /** Wait when a 429 carries no X-Rate-Limit-Retry-After-Seconds. */
  rateLimitFallbackS?: number;
}

/** Wire contract of the serializable rotation state (no secrets): it rides
 * the successor run's payload and the run-metadata checkpoint so Retry-After,
 * failure counters and the round-robin position survive self-chaining,
 * retries and recovery (JOBS-04/STD-07). The schema lives beside the class
 * and the type derives from it, so checkpoint writer and reader can never
 * drift apart silently. */
export const rotationStateSchema = z.object({
  roundRobin: z.number().int().min(0),
  accounts: z.array(
    z.object({
      consecutiveFailures: z.number().int().min(0),
      disabledUntilMs: z.number().min(0),
    }),
  ),
});

export type RotationState = z.infer<typeof rotationStateSchema>;
type AccountHealth = RotationState["accounts"][number];

/**
 * ADR-0005's rotation and degradation policy, pure and deterministic: the
 * clock always comes in as a parameter. Round-robin across healthy accounts;
 * a 429 puts the account aside for whatever Retry-After says; sustained
 * failures (429/403) put it aside for a long period. The cadence degrades to
 * 120 s with a single account and, with none, reports how long to wait until
 * the first re-enable.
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
    this.baseCadenceS = options.baseCadenceS ?? 60;
    this.degradedCadenceS = options.degradedCadenceS ?? 120;
    this.failuresToDisable = options.failuresToDisable ?? 3;
    this.disableMs = options.disableMs ?? 15 * 60_000;
    this.rateLimitFallbackS = options.rateLimitFallbackS ?? 30 * 60;
    // A snapshot for a different number of accounts comes from an older
    // config: discard it and start from healthy accounts.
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

  /** Index of the next account to use, or null when none is available. */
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

  /** Seconds to wait until the next Live Poll. */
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
