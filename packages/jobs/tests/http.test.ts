import { describe, expect, test } from "bun:test";
import { fetchWithRetry } from "../src/opensky/http";

function sequenceFetch(outcomes: (Response | Error)[]): {
  calls: number[];
  fetchImpl: typeof fetch;
} {
  const calls: number[] = [];
  let i = 0;
  const fetchImpl = (async () => {
    calls.push(i);
    const outcome = outcomes[i++];
    if (!outcome) throw new Error("fetch inesperado");
    if (outcome instanceof Error) throw outcome;
    return outcome;
  }) as unknown as typeof fetch;
  return { calls, fetchImpl };
}

function noSleep(): { delays: number[]; sleep: (ms: number) => Promise<void> } {
  const delays: number[] = [];
  return {
    delays,
    sleep: (ms) => {
      delays.push(ms);
      return Promise.resolve();
    },
  };
}

describe("fetchWithRetry", () => {
  test("reintenta errores de red con backoff exponencial", async () => {
    const { calls, fetchImpl } = sequenceFetch([
      new Error("ECONNRESET"),
      new Error("ETIMEDOUT"),
      new Response("ok", { status: 200 }),
    ]);
    const { delays, sleep } = noSleep();

    const res = await fetchWithRetry("https://x.test/", {}, { fetchImpl, sleep });
    expect(res.status).toBe(200);
    expect(calls).toHaveLength(3);
    expect(delays).toEqual([500, 1000]);
  });

  test("reintenta 5xx y devuelve la respuesta buena", async () => {
    const { calls, fetchImpl } = sequenceFetch([
      new Response("boom", { status: 503 }),
      new Response("ok", { status: 200 }),
    ]);
    const { sleep } = noSleep();

    const res = await fetchWithRetry("https://x.test/", {}, { fetchImpl, sleep });
    expect(res.status).toBe(200);
    expect(calls).toHaveLength(2);
  });

  test("agotados los intentos devuelve el último 5xx (el caller decide)", async () => {
    const { calls, fetchImpl } = sequenceFetch([
      new Response("a", { status: 500 }),
      new Response("b", { status: 502 }),
      new Response("c", { status: 503 }),
    ]);
    const { sleep } = noSleep();

    const res = await fetchWithRetry("https://x.test/", {}, { fetchImpl, sleep });
    expect(res.status).toBe(503);
    expect(calls).toHaveLength(3);
  });

  test("4xx (incluido 429) no se reintenta", async () => {
    const { calls, fetchImpl } = sequenceFetch([
      new Response("limit", { status: 429 }),
    ]);
    const { delays, sleep } = noSleep();

    const res = await fetchWithRetry("https://x.test/", {}, { fetchImpl, sleep });
    expect(res.status).toBe(429);
    expect(calls).toHaveLength(1);
    expect(delays).toEqual([]);
  });

  test("un error de red persistente lanza tras agotar intentos", async () => {
    const { calls, fetchImpl } = sequenceFetch([
      new Error("ECONNRESET"),
      new Error("ECONNRESET"),
      new Error("ECONNRESET"),
    ]);
    const { sleep } = noSleep();

    expect(
      fetchWithRetry("https://x.test/", {}, { fetchImpl, sleep }),
    ).rejects.toThrow("ECONNRESET");
    expect(calls.length).toBeLessThanOrEqual(3);
  });

  test("una señal ya abortada corta sin llamar a fetch", async () => {
    const { calls, fetchImpl } = sequenceFetch([]);
    const controller = new AbortController();
    controller.abort(new Error("run cancelado"));

    expect(
      fetchWithRetry(
        "https://x.test/",
        {},
        { fetchImpl, signal: controller.signal, sleep: noSleep().sleep },
      ),
    ).rejects.toThrow("run cancelado");
    expect(calls).toHaveLength(0);
  });
});
