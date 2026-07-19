import { fetchWithRetry } from "./http";
import { parseTokenBody } from "./parse";

export interface OpenSkyAccount {
  /** Nombre corto para logs y métricas; nunca el client_id real. */
  label: string;
  clientId: string;
  clientSecret: string;
}

export const TOKEN_URL =
  "https://auth.opensky-network.org/auth/realms/opensky-network/protocol/openid-connect/token";

/** Margen de renovación previo al expires_in real (~30 min) para no pillar un
 * token al borde de caducar a mitad de request. Con TTLs cortos el margen se
 * acota a la mitad del TTL: la caché nunca sobrevive al token (JOBS-08). */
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
 * OAuth2 client-credentials de OpenSky, con caché por cuenta. `expires_in` de
 * la respuesta es la fuente de verdad del TTL (la doc dice 30 min, pero no se
 * hardcodea). Ante un 401 del API el llamante debe `invalidate()` y reintentar.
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
        `Token OAuth2 falló para ${this.account.label}: HTTP ${response.status}`,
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
