import type { BoundingBox } from "./bbox";
import type { RawStateVector } from "./map-states";

const STATES_URL = "https://opensky-network.org/api/states/all";

export type StatesResult =
  | {
      kind: "ok";
      time: number;
      states: readonly RawStateVector[] | null;
      creditsRemaining: number | null;
    }
  | { kind: "rate_limited"; retryAfterS: number | null }
  | { kind: "unauthorized" }
  | { kind: "forbidden" }
  | { kind: "http_error"; status: number };

function numberHeader(response: Response, name: string): number | null {
  const raw = response.headers.get(name);
  if (raw === null) return null;
  const value = Number(raw);
  return Number.isFinite(value) ? value : null;
}

/**
 * Un Live Poll a /states/all con Bounding Box. No lanza en errores HTTP
 * esperables (401/403/429): los devuelve como resultado tipado para que la
 * política de rotación decida.
 */
export async function fetchStatesAll(
  token: string,
  bbox: BoundingBox,
  fetchImpl: typeof fetch = fetch,
): Promise<StatesResult> {
  const url = new URL(STATES_URL);
  url.searchParams.set("lamin", String(bbox.lamin));
  url.searchParams.set("lomin", String(bbox.lomin));
  url.searchParams.set("lamax", String(bbox.lamax));
  url.searchParams.set("lomax", String(bbox.lomax));

  const response = await fetchImpl(url, {
    headers: { Authorization: `Bearer ${token}` },
  });

  if (response.status === 429) {
    return {
      kind: "rate_limited",
      retryAfterS: numberHeader(response, "X-Rate-Limit-Retry-After-Seconds"),
    };
  }
  if (response.status === 401) return { kind: "unauthorized" };
  if (response.status === 403) return { kind: "forbidden" };
  if (!response.ok) return { kind: "http_error", status: response.status };

  const body = (await response.json()) as {
    time: number;
    states: RawStateVector[] | null;
  };
  return {
    kind: "ok",
    time: body.time,
    states: body.states,
    creditsRemaining: numberHeader(response, "X-Rate-Limit-Remaining"),
  };
}
