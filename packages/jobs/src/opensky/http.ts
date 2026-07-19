/** Transporte HTTP con timeout, señal de cancelación y retry con backoff
 * para errores de red y 5xx (JOBS-03/07). 4xx nunca se reintenta: es una
 * respuesta del protocolo que debe decidir el caller (429 → rotación). */

export interface FetchRetryOptions {
  fetchImpl?: typeof fetch;
  /** Intentos totales, incluido el primero. */
  attempts?: number;
  baseDelayMs?: number;
  /** Timeout por intento (un fetch colgado no debe comerse el maxDuration). */
  timeoutMs?: number;
  /** Señal del run de Trigger: cancela el request al cancelar el run. */
  signal?: AbortSignal;
  sleep?: (ms: number) => Promise<void>;
}

const defaultSleep = (ms: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, ms));

export async function fetchWithRetry(
  url: string | URL,
  init: RequestInit,
  options: FetchRetryOptions = {},
): Promise<Response> {
  const fetchImpl = options.fetchImpl ?? fetch;
  const attempts = options.attempts ?? 3;
  const baseDelayMs = options.baseDelayMs ?? 500;
  const timeoutMs = options.timeoutMs ?? 15_000;
  const sleep = options.sleep ?? defaultSleep;

  let lastError: unknown;
  for (let attempt = 0; attempt < attempts; attempt++) {
    if (options.signal?.aborted) throw options.signal.reason;
    if (attempt > 0) await sleep(baseDelayMs * 2 ** (attempt - 1));

    const timeout = AbortSignal.timeout(timeoutMs);
    const signal = options.signal
      ? AbortSignal.any([options.signal, timeout])
      : timeout;
    try {
      const response = await fetchImpl(url, { ...init, signal });
      if (response.status < 500 || attempt === attempts - 1) return response;
      lastError = new Error(`HTTP ${response.status}`);
    } catch (error) {
      // Cancelación externa: no es un fallo del endpoint, no se reintenta.
      if (options.signal?.aborted) throw options.signal.reason;
      lastError = error;
    }
  }
  throw lastError;
}
