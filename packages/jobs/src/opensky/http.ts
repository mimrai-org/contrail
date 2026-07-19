/** HTTP transport with per-request timeout, cancellation signal and
 * backoff retries for network errors and 5xx (JOBS-03/07). 4xx is never
 * retried: it is a protocol response the caller must decide on
 * (429 → rotation policy). */

export interface FetchRetryOptions {
  fetchImpl?: typeof fetch;
  /** Total attempts, including the first one. */
  attempts?: number;
  baseDelayMs?: number;
  /** Per-attempt timeout (a hung fetch must not eat into maxDuration). */
  timeoutMs?: number;
  /** Trigger run signal: cancels the request when the run is cancelled. */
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
      // External cancellation is not an endpoint failure: do not retry.
      if (options.signal?.aborted) throw options.signal.reason;
      lastError = error;
    }
  }
  throw lastError;
}
