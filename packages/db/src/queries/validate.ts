/** Runtime bounds for query inputs (report Phase 2.4): these queries back
 * agent Tools, so out-of-range values must fail fast and loudly instead of
 * turning into unbounded scans or nonsense SQL. */

export function assertIntInRange(
  name: string,
  value: number,
  min: number,
  max: number,
): void {
  if (!Number.isInteger(value) || value < min || value > max) {
    throw new RangeError(
      `${name} must be an integer in [${min}, ${max}], got ${value}`,
    );
  }
}

/**
 * Longest interval an explicit `from`/`to` may span.
 *
 * Same reasoning as the bounds above: these queries back agent Tools, and an
 * open-ended interval is exactly the unbounded scan this module exists to
 * prevent. 24 h is generous against the 5 h Window and the minutes-long
 * intervals a Trajectory asks for.
 */
export const MAX_INTERVAL_SECONDS = 24 * 60 * 60;

export interface TimeInterval {
  /** Inclusive start, epoch seconds UTC. */
  fromEpoch: number;
  /** Exclusive end, epoch seconds UTC. */
  toEpoch: number;
}

/**
 * Parses an explicit `from`/`to` pair into the half-open interval
 * `[from, to)`, in epoch seconds.
 *
 * Half-open so that back-to-back intervals tile without double-counting a
 * State Vector that lands exactly on a boundary.
 *
 * Epoch seconds rather than a formatted DateTime string because ClickHouse's
 * `DateTime` parameter binding is timezone-sensitive at the edges, and
 * `toDateTime(<unix seconds>)` is not — an instant stays an instant.
 */
export function assertInterval(from: unknown, to: unknown): TimeInterval {
  if (typeof from !== "string" || typeof to !== "string") {
    throw new RangeError(
      "from and to must be given together as ISO 8601 timestamps; " +
        `got from=${JSON.stringify(from)}, to=${JSON.stringify(to)}`,
    );
  }
  const fromMs = Date.parse(from);
  const toMs = Date.parse(to);
  if (!Number.isFinite(fromMs)) {
    throw new RangeError(`from must be an ISO 8601 timestamp, got ${from}`);
  }
  if (!Number.isFinite(toMs)) {
    throw new RangeError(`to must be an ISO 8601 timestamp, got ${to}`);
  }
  if (fromMs >= toMs) {
    throw new RangeError(`from must be strictly before to, got ${from} .. ${to}`);
  }
  const spanSeconds = (toMs - fromMs) / 1000;
  if (spanSeconds > MAX_INTERVAL_SECONDS) {
    throw new RangeError(
      `interval must span at most ${MAX_INTERVAL_SECONDS} s, got ${spanSeconds} s (${from} .. ${to})`,
    );
  }
  return { fromEpoch: Math.floor(fromMs / 1000), toEpoch: Math.floor(toMs / 1000) };
}

export interface TimeWindowParams {
  from?: string | null;
  to?: string | null;
  sinceSeconds?: number;
}

/**
 * A read's time selection: either a lookback anchored to the present, or an
 * absolute interval.
 */
export type TimeWindow =
  | { kind: "since"; sinceSeconds: number }
  | ({ kind: "interval" } & TimeInterval);

/**
 * Resolves the two mutually exclusive ways to ask for time.
 *
 * Passing both a lookback and an absolute interval is an error rather than a
 * silent precedence rule: the two express different intents ("what is up
 * right now" vs "what was up at 14:32"), and quietly honouring one would make
 * the component narrate a window it is not showing.
 *
 * `sinceSeconds` must therefore reach here as `undefined` when the caller
 * omitted it — apply defaults *after* this call, never before.
 */
export function resolveTimeWindow(
  { from, to, sinceSeconds }: TimeWindowParams,
  defaultSinceSeconds: number,
): TimeWindow {
  const hasInterval = from != null || to != null;
  if (hasInterval && sinceSeconds !== undefined) {
    throw new RangeError(
      "sinceSeconds and from/to are mutually exclusive: sinceSeconds is a " +
        "lookback from now, from/to is an absolute interval. Pass one.",
    );
  }
  if (hasInterval) return { kind: "interval", ...assertInterval(from, to) };
  const seconds = sinceSeconds ?? defaultSinceSeconds;
  assertIntInRange("sinceSeconds", seconds, 1, 3600);
  return { kind: "since", sinceSeconds: seconds };
}

/** ICAO24 is a 24-bit transponder address serialized as 6 hex chars. */
const ICAO24_RE = /^[0-9a-f]{6}$/i;

/**
 * Validates an ICAO24 address and returns it lowercased.
 *
 * Ingestion lowercases on write (`map-states.ts`), and `icao24` is the first
 * column of the `states` sort key, so a mixed-case address passed straight
 * through would match nothing while looking like a legitimate empty result.
 * Normalising here keeps that failure impossible rather than merely rare.
 */
export function assertIcao24(value: unknown): string {
  if (typeof value !== "string" || !ICAO24_RE.test(value)) {
    throw new RangeError(
      `icao24 must be 6 hex characters, got ${JSON.stringify(value)}`,
    );
  }
  return value.toLowerCase();
}

export interface BoundingBoxParams {
  latMin: number;
  latMax: number;
  lonMin: number;
  lonMax: number;
}

export function assertBoundingBox(bbox: BoundingBoxParams): void {
  for (const [name, value, min, max] of [
    ["latMin", bbox.latMin, -90, 90],
    ["latMax", bbox.latMax, -90, 90],
    ["lonMin", bbox.lonMin, -180, 180],
    ["lonMax", bbox.lonMax, -180, 180],
  ] as const) {
    if (typeof value !== "number" || !Number.isFinite(value) || value < min || value > max) {
      throw new RangeError(`${name} must be a finite number in [${min}, ${max}], got ${value}`);
    }
  }
  if (bbox.latMin >= bbox.latMax || bbox.lonMin >= bbox.lonMax) {
    throw new RangeError(
      "bounding box must satisfy latMin < latMax and lonMin < lonMax",
    );
  }
}
