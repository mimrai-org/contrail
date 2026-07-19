import { fetchWithRetry } from "./http";
import { parseTokenBody } from "./parse";

export interface OpenSkyAccount {
  /** Short name for logs and metrics; never the real client_id. */
  label: string;
  clientId: string;
  clientSecret: string;
}

export const TOKEN_URL =
  "https://auth.opensky-network.org/auth/realms/opensky-network/protocol/openid-connect/token";

/** Refresh margin ahead of the real expires_in (~30 min) so we never grab a
 * token about to expire mid-request. For short TTLs the margin is capped at
 * half the TTL: the cache can never outlive the token (JOBS-08). */
const REFRESH_MARGIN_S = 60;

export interface TokenManagerOptions {
  fetchImpl?: typeof fetch;
  now?: () => number;
}

interface CachedToken {
  accessToken: string;
  expiresAtMs: number;
}

/**
 * OpenSky OAuth2 client-credentials flow, with a per-account cache. The
 * response's `expires_in` is the source of truth for the TTL (the docs say
 * 30 min, but it is not hardcoded). On a 401 from the API the caller must
 * `invalidate()` and retry once.
 */
export class TokenManager {
  private cache: CachedToken | null = null;

  constructor(
    readonly account: OpenSkyAccount,
    private readonly options: TokenManagerOptions = {},
  ) {}

  async getToken(signal?: AbortSignal): Promise<string> {
    const now = (this.options.now ?? Date.now)();
    if (this.cache && now < this.cache.expiresAtMs) {
      return this.cache.accessToken;
    }

    const response = await fetchWithRetry(
      TOKEN_URL,
      {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          grant_type: "client_credentials",
          client_id: this.account.clientId,
          client_secret: this.account.clientSecret,
        }),
      },
      { fetchImpl: this.options.fetchImpl, signal },
    );
    if (!response.ok) {
      throw new Error(
        `OAuth2 token request failed for ${this.account.label}: HTTP ${response.status}`,
      );
    }
    const { accessToken, expiresInS } = parseTokenBody(await response.json());
    const marginS = Math.min(REFRESH_MARGIN_S, Math.floor(expiresInS / 2));
    this.cache = {
      accessToken,
      expiresAtMs: now + (expiresInS - marginS) * 1000,
    };
    return accessToken;
  }

  invalidate(): void {
    this.cache = null;
  }
}
