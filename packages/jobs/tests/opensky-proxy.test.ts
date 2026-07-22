import { describe, expect, test } from "bun:test";
import {
  configFromEnv,
  makeHandler,
  type ProxyConfig,
} from "../scripts/opensky-proxy";

const config: ProxyConfig = {
  token: "s3cr3t-token-16chars",
  apiUpstream: "https://api.example",
  authUpstream: "https://auth.example",
  timeoutMs: 1_000,
  port: 8787,
};

interface Recorded {
  url: string;
  method: string;
  authorization: string | null;
  body: string | null;
}

function recordingFetch(response: Response): {
  calls: Recorded[];
  fetchImpl: typeof fetch;
} {
  const calls: Recorded[] = [];
  const fetchImpl = (async (input: unknown, init?: RequestInit) => {
    calls.push({
      url: String(input),
      method: init?.method ?? "GET",
      authorization: new Headers(init?.headers).get("Authorization"),
      body: init?.body ? await new Response(init.body).text() : null,
    });
    return response;
  }) as typeof fetch;
  return { calls, fetchImpl };
}

describe("configFromEnv", () => {
  test("rejects a missing or short PROXY_TOKEN (open proxy guard)", () => {
    expect(() => configFromEnv({})).toThrow(/PROXY_TOKEN/);
    expect(() => configFromEnv({ PROXY_TOKEN: "short" })).toThrow(
      /PROXY_TOKEN/,
    );
  });

  test("defaults to the real OpenSky hosts and strips trailing slashes", () => {
    const parsed = configFromEnv({
      PROXY_TOKEN: config.token,
      OPENSKY_API_UPSTREAM: "https://api.example/",
    });
    expect(parsed.apiUpstream).toBe("https://api.example");
    expect(parsed.authUpstream).toBe("https://auth.opensky-network.org");
  });
});

describe("makeHandler", () => {
  test("/healthz responds without auth", async () => {
    const { fetchImpl } = recordingFetch(new Response("nope"));
    const response = await makeHandler(config, fetchImpl)(
      new Request("http://proxy/healthz"),
    );
    expect(response.status).toBe(200);
  });

  test("a wrong or missing token is an opaque 404 that never reaches upstream", async () => {
    const { calls, fetchImpl } = recordingFetch(new Response("nope"));
    const handler = makeHandler(config, fetchImpl);
    for (const path of [
      "/api/states/all",
      "/wrong-token-16chars/api/states/all",
      `/${config.token}/other/thing`,
      `/${config.token}`,
    ]) {
      const response = await handler(new Request(`http://proxy${path}`));
      expect(response.status).toBe(404);
    }
    expect(calls).toHaveLength(0);
  });

  test("routes /api to the api upstream keeping query, Authorization and rate-limit headers", async () => {
    const { calls, fetchImpl } = recordingFetch(
      new Response(JSON.stringify({ time: 1, states: [] }), {
        status: 200,
        headers: {
          "Content-Type": "application/json",
          "X-Rate-Limit-Remaining": "3990",
          "X-Custom-Internal": "leaky",
        },
      }),
    );
    const response = await makeHandler(config, fetchImpl)(
      new Request(
        `http://proxy/${config.token}/api/states/all?lamin=24.2&lomax=-66.8`,
        { headers: { Authorization: "Bearer tok" } },
      ),
    );

    expect(calls[0]?.url).toBe(
      "https://api.example/api/states/all?lamin=24.2&lomax=-66.8",
    );
    expect(calls[0]?.authorization).toBe("Bearer tok");
    expect(response.status).toBe(200);
    expect(response.headers.get("X-Rate-Limit-Remaining")).toBe("3990");
    expect(response.headers.get("X-Custom-Internal")).toBeNull();
  });

  test("routes /auth POSTs with their form body to the auth upstream", async () => {
    const { calls, fetchImpl } = recordingFetch(
      new Response("{}", { status: 200 }),
    );
    await makeHandler(config, fetchImpl)(
      new Request(`http://proxy/${config.token}/auth/realms/x/token`, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: "grant_type=client_credentials",
      }),
    );
    expect(calls[0]?.url).toBe("https://auth.example/auth/realms/x/token");
    expect(calls[0]?.method).toBe("POST");
    expect(calls[0]?.body).toBe("grant_type=client_credentials");
  });

  test("passes upstream statuses through untouched (429 drives the rotation)", async () => {
    const { fetchImpl } = recordingFetch(
      new Response("slow down", {
        status: 429,
        headers: { "X-Rate-Limit-Retry-After-Seconds": "600" },
      }),
    );
    const response = await makeHandler(config, fetchImpl)(
      new Request(`http://proxy/${config.token}/api/states/all`),
    );
    expect(response.status).toBe(429);
    expect(response.headers.get("X-Rate-Limit-Retry-After-Seconds")).toBe(
      "600",
    );
  });

  test("an unreachable upstream is a 502, not a crash", async () => {
    const fetchImpl = (async () => {
      throw new Error("connect ECONNREFUSED");
    }) as unknown as typeof fetch;
    const response = await makeHandler(config, fetchImpl)(
      new Request(`http://proxy/${config.token}/api/states/all`),
    );
    expect(response.status).toBe(502);
  });
});
