import type { BoundingBox } from "./bbox";
import { fetchWithRetry } from "./http";
import type { RawStateVector } from "./map-states";
import { parseStatesBody } from "./parse";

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

export interface FetchStatesOptions {
  fetchImpl?: typeof fetch;
  signal?: AbortSignal;
}

function numberHeader(response: Response, name: string): number | null {
  const raw = response.headers.get(name);
  if (raw === null) return null;
  const value = Number(raw);
  return Number.isFinite(value) ? value : null;
}

/**
 * Un Live Poll a /states/all con Bounding Box. Red y 5xx se reintentan con
 * backoff dentro de fetchWithRetry; los estados HTTP esperables (401/403/429)
 * se devuelven como resultado tipado para que la política de rotación decida.
 * Un `http_error` ya agotó sus reintentos. Un 200 malformado lanza
 * ProtocolError (jamás cuenta como poll vacío exitoso).
 */
export async function fetchStatesAll(
  token: string,
  bbox: BoundingBox,
  options: FetchStatesOptions = {},
): Promise<StatesResult> {
  const url = new URL(STATES_URL);
  url.searchParams.set("lamin", String(bbox.lamin));
  url.searchParams.set("lomin", String(bbox.lomin));
  url.searchParams.set("lamax", String(bbox.lamax));
  url.searchParams.set("lomax", String(bbox.lomax));

  const response = await fetchWithRetry(
    url,
    { headers: { Authorization: `Bearer ${token}` } },
    { fetchImpl: options.fetchImpl, signal: options.signal },
  );

  if (response.status === 429) {
    return {
      kind: "rate_limited",
      retryAfterS: numberHeader(response, "X-Rate-Limit-Retry-After-Seconds"),
    };
  }
  if (response.status === 401) return { kind: "unauthorized" };
  if (response.status === 403) return { kind: "forbidden" };
  if (!response.ok) return { kind: "http_error", status: response.status };

  const body = parseStatesBody(await response.json());
  return {
    kind: "ok",
    time: body.time,
    states: body.states,
    creditsRemaining: numberHeader(response, "X-Rate-Limit-Remaining"),
  };
}
