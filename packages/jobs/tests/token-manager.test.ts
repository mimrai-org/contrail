import { describe, expect, test } from "bun:test";
import {
  buildTokenUrl,
  OAuthCredentialError,
  TokenManager,
} from "../src/opensky/token-manager";

const account = {
  label: "opensky-1",
  clientId: "client-a",
  clientSecret: "secret-a",
};

/** Injected wherever the URL is asserted so the test stays hermetic: the
 * module-level TOKEN_URL depends on OPENSKY_BASE_URL, which bun test picks
 * up from .env.local. */
const testTokenUrl = "https://opensky.test/token";

function tokenResponse(token: string, expiresIn = 1800): Response {
  return new Response(
    JSON.stringify({ access_token: token, expires_in: expiresIn }),
    { status: 200, headers: { "Content-Type": "application/json" } },
  );
}

interface Recorded {
  url: string;
  body: string;
  contentType: string | null;
}

function recordingFetch(responses: Response[]): {
  calls: Recorded[];
  fetchImpl: typeof fetch;
} {
  const calls: Recorded[] = [];
  const fetchImpl = (async (input: unknown, init?: RequestInit) => {
    calls.push({
      url: String(input),
      body: String(init?.body),
      contentType: new Headers(init?.headers).get("Content-Type"),
    });
    const next = responses.shift();
    if (!next) throw new Error("unexpected fetch");
    return next;
  }) as typeof fetch;
  return { calls, fetchImpl };
}

describe("buildTokenUrl", () => {
  test("defaults to the public OpenSky auth host", () => {
    expect(buildTokenUrl()).toBe(
      "https://auth.opensky-network.org/auth/realms/opensky-network/protocol/openid-connect/token",
    );
  });

  test("appends the token path to a custom base", () => {
    expect(buildTokenUrl("https://proxy.example.com")).toBe(
      "https://proxy.example.com/auth/realms/opensky-network/protocol/openid-connect/token",
    );
  });

  test("strips trailing slashes from the base", () => {
    expect(buildTokenUrl("https://proxy.example.com///")).toBe(
      "https://proxy.example.com/auth/realms/opensky-network/protocol/openid-connect/token",
    );
  });
});

describe("TokenManager", () => {
  test("requests the token with form-encoded client credentials", async () => {
    const { calls, fetchImpl } = recordingFetch([tokenResponse("tok1")]);
    const manager = new TokenManager(account, {
      fetchImpl,
      now: () => 0,
      tokenUrl: testTokenUrl,
    });

    expect(await manager.getToken()).toBe("tok1");
    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe(testTokenUrl);
    expect(calls[0]?.contentType).toContain(
      "application/x-www-form-urlencoded",
    );
    const params = new URLSearchParams(calls[0]?.body);
    expect(params.get("grant_type")).toBe("client_credentials");
    expect(params.get("client_id")).toBe("client-a");
    expect(params.get("client_secret")).toBe("secret-a");
  });

  test("caches the token until the margin before expires_in", async () => {
    let now = 0;
    const { calls, fetchImpl } = recordingFetch([
      tokenResponse("tok1", 1800),
      tokenResponse("tok2", 1800),
    ]);
    const manager = new TokenManager(account, { fetchImpl, now: () => now });

    await manager.getToken();
    now = 1_739_000; // 1739 s: within 1800 minus the 60 s margin
    expect(await manager.getToken()).toBe("tok1");
    expect(calls).toHaveLength(1);

    now = 1_741_000; // past the margin → refresh
    expect(await manager.getToken()).toBe("tok2");
    expect(calls).toHaveLength(2);
  });

  test("invalidate() forces a fresh token (401 case)", async () => {
    const { calls, fetchImpl } = recordingFetch([
      tokenResponse("tok1"),
      tokenResponse("tok2"),
    ]);
    const manager = new TokenManager(account, { fetchImpl, now: () => 0 });

    await manager.getToken();
    manager.invalidate();
    expect(await manager.getToken()).toBe("tok2");
    expect(calls).toHaveLength(2);
  });

  test("a 400/401/403 throws a typed OAuthCredentialError (STD-07)", async () => {
    for (const status of [400, 401, 403]) {
      const { fetchImpl } = recordingFetch([new Response("nope", { status })]);
      const manager = new TokenManager(account, { fetchImpl, now: () => 0 });
      try {
        await manager.getToken();
        throw new Error("expected getToken to reject");
      } catch (error) {
        expect(error).toBeInstanceOf(OAuthCredentialError);
        expect((error as OAuthCredentialError).status).toBe(status);
        expect((error as Error).message).toMatch(/opensky-1/);
      }
    }
  });

  test("a 5xx after retries throws a generic (hard) error, not a credential one", async () => {
    // fetchWithRetry retries 5xx: give it three 500s (attempts default = 3).
    const { fetchImpl } = recordingFetch([
      new Response("boom", { status: 500 }),
      new Response("boom", { status: 500 }),
      new Response("boom", { status: 500 }),
    ]);
    const manager = new TokenManager(account, { fetchImpl, now: () => 0 });
    try {
      await manager.getToken();
      throw new Error("expected getToken to reject");
    } catch (error) {
      expect(error).not.toBeInstanceOf(OAuthCredentialError);
      expect((error as Error).message).toMatch(/500/);
    }
  });

  test("the cache never outlives a short expires_in (JOBS-08)", async () => {
    let now = 0;
    const { calls, fetchImpl } = recordingFetch([
      tokenResponse("tok1", 10),
      tokenResponse("tok2", 10),
    ]);
    const manager = new TokenManager(account, { fetchImpl, now: () => now });

    await manager.getToken();
    now = 4_000; // margin capped at ttl/2 = 5 s → still cached at 4 s
    expect(await manager.getToken()).toBe("tok1");
    now = 6_000; // at 6 s it refreshes: never serves an expired 10 s token
    expect(await manager.getToken()).toBe("tok2");
    expect(calls).toHaveLength(2);
  });

  test("a malformed token body throws ProtocolError", async () => {
    const { fetchImpl } = recordingFetch([
      new Response(JSON.stringify({ access_token: "tok" }), { status: 200 }),
    ]);
    const manager = new TokenManager(account, { fetchImpl, now: () => 0 });

    expect(manager.getToken()).rejects.toThrow(/Malformed/);
  });
});
