#!/usr/bin/env bun
/**
 * OpenSky reverse proxy for the homeserver. OpenSky blocks datacenter IPs
 * (ADR-0006), so the Trigger cloud worker can't call it directly: its
 * requests enter here through a Cloudflare Tunnel and leave via the
 * residential IP. Standalone on purpose: Bun only, zero dependencies — copy
 * this file to the homeserver and run it under systemd.
 *
 * Routes (capability URL: the first path segment is the secret, so the
 * client only needs the env OPENSKY_BASE_URL = https://<tunnel>/<token>):
 *   GET /healthz                → ok, no auth (monitoring)
 *   ANY /<token>/api/...        → OPENSKY_API_UPSTREAM/api/...
 *   ANY /<token>/auth/...       → OPENSKY_AUTH_UPSTREAM/auth/...
 * Any other route or an invalid token → 404, without revealing why.
 *
 * Env: PROXY_TOKEN (required, ≥16 chars: without it this would be a public
 * open proxy), OPENSKY_API_UPSTREAM, OPENSKY_AUTH_UPSTREAM, PORT,
 * UPSTREAM_TIMEOUT_MS.
 */
import { timingSafeEqual } from "node:crypto";

export interface ProxyConfig {
  token: string;
  apiUpstream: string;
  authUpstream: string;
  timeoutMs: number;
  port: number;
}

type Env = Record<string, string | undefined>;

const stripSlash = (url: string): string => url.replace(/\/+$/, "");

export function configFromEnv(env: Env = process.env): ProxyConfig {
  const token = env.PROXY_TOKEN;
  if (!token || token.length < 16) {
    throw new Error(
      "PROXY_TOKEN missing or shorter than 16 chars: refusing to start an open proxy",
    );
  }
  return {
    token,
    apiUpstream: stripSlash(
      env.OPENSKY_API_UPSTREAM ?? "https://opensky-network.org",
    ),
    authUpstream: stripSlash(
      env.OPENSKY_AUTH_UPSTREAM ?? "https://auth.opensky-network.org",
    ),
    timeoutMs: Number(env.UPSTREAM_TIMEOUT_MS ?? 20_000),
    port: Number(env.PORT ?? 8787),
  };
}

/** The jobs client only interprets these response headers (client.ts); the
 * rest is not forwarded. content-encoding/length are left out on purpose:
 * fetch already decompressed the body. */
const RESPONSE_HEADERS = [
  "content-type",
  "x-rate-limit-remaining",
  "x-rate-limit-retry-after-seconds",
  "retry-after",
] as const;

const REQUEST_HEADERS = ["authorization", "content-type", "accept"] as const;

function tokenMatches(candidate: string, token: string): boolean {
  const a = Buffer.from(candidate);
  const b = Buffer.from(token);
  return a.length === b.length && timingSafeEqual(a, b);
}

export function makeHandler(
  config: ProxyConfig,
  fetchImpl: typeof fetch = fetch,
): (req: Request) => Promise<Response> {
  return async (req) => {
    const url = new URL(req.url);
    if (url.pathname === "/healthz") return new Response("ok\n");

    const match = /^\/([^/]+)(\/(?:api|auth)\/.+)$/.exec(url.pathname);
    if (!match || !tokenMatches(match[1]!, config.token)) {
      return new Response("not found\n", { status: 404 });
    }
    const path = match[2]!;
    const base = path.startsWith("/api/")
      ? config.apiUpstream
      : config.authUpstream;

    const headers = new Headers();
    for (const name of REQUEST_HEADERS) {
      const value = req.headers.get(name);
      if (value) headers.set(name, value);
    }

    let response: Response;
    try {
      response = await fetchImpl(base + path + url.search, {
        method: req.method,
        headers,
        body: req.body,
        signal: AbortSignal.timeout(config.timeoutMs),
      });
    } catch (error) {
      console.error(`upstream ${base} failed:`, error);
      return new Response("bad gateway\n", { status: 502 });
    }

    const out = new Headers();
    for (const name of RESPONSE_HEADERS) {
      const value = response.headers.get(name);
      if (value) out.set(name, value);
    }
    console.log(
      `${req.method} ${path} → ${response.status} credits=${response.headers.get("x-rate-limit-remaining") ?? "-"}`,
    );
    return new Response(response.body, {
      status: response.status,
      headers: out,
    });
  };
}

if (import.meta.main) {
  const config = configFromEnv();
  Bun.serve({ port: config.port, fetch: makeHandler(config) });
  console.log(
    `opensky-proxy on :${config.port} → ${config.apiUpstream} | ${config.authUpstream}`,
  );
}
