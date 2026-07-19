import { describe, expect, test } from "bun:test";
import { TokenManager } from "../src/opensky/token-manager";

const account = {
  label: "opensky-1",
  clientId: "client-a",
  clientSecret: "secret-a",
};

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
    if (!next) throw new Error("fetch inesperado");
    return next;
  }) as typeof fetch;
  return { calls, fetchImpl };
}

describe("TokenManager", () => {
  test("pide el token con client-credentials form-encoded", async () => {
    const { calls, fetchImpl } = recordingFetch([tokenResponse("tok1")]);
    const manager = new TokenManager(account, { fetchImpl, now: () => 0 });

    expect(await manager.getToken()).toBe("tok1");
    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe(
      "https://auth.opensky-network.org/auth/realms/opensky-network/protocol/openid-connect/token",
    );
    expect(calls[0]?.contentType).toContain(
      "application/x-www-form-urlencoded",
    );
    const params = new URLSearchParams(calls[0]?.body);
    expect(params.get("grant_type")).toBe("client_credentials");
    expect(params.get("client_id")).toBe("client-a");
    expect(params.get("client_secret")).toBe("secret-a");
  });

  test("cachea el token hasta el margen previo a expires_in", async () => {
    let now = 0;
    const { calls, fetchImpl } = recordingFetch([
      tokenResponse("tok1", 1800),
      tokenResponse("tok2", 1800),
    ]);
    const manager = new TokenManager(account, { fetchImpl, now: () => now });

    await manager.getToken();
    now = 1_739_000; // 1739 s: dentro de 1800 - 60 de margen
    expect(await manager.getToken()).toBe("tok1");
    expect(calls).toHaveLength(1);

    now = 1_741_000; // pasado el margen → refresh
    expect(await manager.getToken()).toBe("tok2");
    expect(calls).toHaveLength(2);
  });

  test("invalidate() fuerza un token nuevo (caso 401)", async () => {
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

  test("una respuesta no-2xx lanza con el label de la cuenta", async () => {
    const { fetchImpl } = recordingFetch([new Response("nope", { status: 400 })]);
    const manager = new TokenManager(account, { fetchImpl, now: () => 0 });

    expect(manager.getToken()).rejects.toThrow(/opensky-1.*400/);
  });

  test("la caché nunca sobrevive a un expires_in corto (JOBS-08)", async () => {
    let now = 0;
    const { calls, fetchImpl } = recordingFetch([
      tokenResponse("tok1", 10),
      tokenResponse("tok2", 10),
    ]);
    const manager = new TokenManager(account, { fetchImpl, now: () => now });

    await manager.getToken();
    now = 4_000; // margen acotado a ttl/2 = 5 s → sigue cacheado a los 4 s
    expect(await manager.getToken()).toBe("tok1");
    now = 6_000; // a los 6 s ya refresca: jamás usa un token de 10 s caducado
    expect(await manager.getToken()).toBe("tok2");
    expect(calls).toHaveLength(2);
  });

  test("un cuerpo de token malformado lanza ProtocolError", async () => {
    const { fetchImpl } = recordingFetch([
      new Response(JSON.stringify({ access_token: "tok" }), { status: 200 }),
    ]);
    const manager = new TokenManager(account, { fetchImpl, now: () => 0 });

    expect(manager.getToken()).rejects.toThrow(/malformada/);
  });
});
