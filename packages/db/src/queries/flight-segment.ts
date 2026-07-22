import { clickhouse } from "../client";
import { MAX_SAMPLE_GAP_SECONDS } from "./detectors";
import { assertIcao24 } from "./validate";

/**
 * The **Flight Segment**: one continuous airborne run of a live aircraft,
 * derived from `states`.
 *
 * This is *not* the historical **Flight**. `flights` is the frozen Zenodo
 * flightlist (2019-01 → 2021-06) and carries a real departure and arrival with
 * named airports; live ingestion never writes to it (ADR-0004). An aircraft
 * aloft right now therefore has no `flights` row, and "from departure to
 * destination" has to be *reconstructed* from the State Vectors we happen to
 * hold.
 *
 * The reconstruction is honest about what it cannot see. A segment ends for
 * five different reasons and only one of them is a landing, so each end
 * carries its own cause rather than being narrated as an arrival. See
 * ADR-0009.
 */

/**
 * Why a Flight Segment begins where it does.
 *
 * - `takeoff` — an `on_ground` 1→0 transition was observed. A real departure.
 * - `entered-coverage` — the first vector sits at the edge of the Bounding
 *   Box heading inward: the aircraft flew in, and departed outside CONUS.
 * - `coverage-gap` — the preceding vector is more than
 *   {@link MAX_SAMPLE_GAP_SECONDS} old, or absent. The path begins mid-flight
 *   and we do not know what came before.
 * - `retention-start` — the first vector is the oldest we hold for anything.
 *   The segment is truncated by when Ingestion began, not by the aircraft.
 */
export type SegmentStartCause =
  "takeoff" | "entered-coverage" | "coverage-gap" | "retention-start";

/**
 * Why a Flight Segment ends where it does.
 *
 * - `landing` — an `on_ground` 0→1 transition was observed. A real arrival.
 * - `left-coverage` — the last vector sits at the edge of the Bounding Box
 *   heading outward: the aircraft flew out of CONUS still airborne.
 * - `coverage-gap` — observation simply stops. ADR-0006 records that
 *   Ingestion has real holes; this is one of them, not a vanished aircraft.
 * - `airborne` — the last vector is current. The flight is still in progress
 *   and has no end yet.
 */
export type SegmentEndCause =
  "landing" | "left-coverage" | "coverage-gap" | "airborne";

export interface FlightSegment {
  icao24: string;
  /** Inclusive ISO 8601 UTC start of the segment. */
  from: string;
  /** Exclusive ISO 8601 UTC end — one second past the last vector. */
  to: string;
  startCause: SegmentStartCause;
  endCause: SegmentEndCause;
  /** State Vectors the segment spans. */
  vectorCount: number;
}

/**
 * The Bounding Box Ingestion captures, duplicated from
 * `packages/jobs/src/opensky/bbox.ts` (`CONUS_BBOX`).
 *
 * Duplicated rather than imported: `@repo/db` is the read layer and must not
 * depend on the ingestion package. If ADR-0005's box ever moves, both copies
 * change — the contract test in `tests/flight-segment.test.ts` asserts they
 * still agree.
 */
export const COVERAGE_BBOX = {
  latMin: 24.4,
  latMax: 49.4,
  lonMin: -125,
  lonMax: -66.9,
} as const;

/**
 * How close to the Bounding Box edge counts as "at the edge", in degrees.
 *
 * 0.5° is roughly 55 km — about six minutes at cruise, or five to twelve
 * polls. Wide enough that an aircraft whose last vector landed just inside the
 * box before it crossed is still recognised as having left; narrow enough that
 * a coverage hole in the interior is never mistaken for one.
 */
export const EDGE_PROXIMITY_DEGREES = 0.5;

/**
 * How recent the newest vector must be for a segment to count as still in
 * progress, in seconds.
 *
 * 300 s is five poll cadences at the 60 s base rate (ADR-0005). Beyond that,
 * silence is a coverage gap rather than a flight in progress — saying "still
 * airborne" about an aircraft last seen an hour ago would be a claim, and the
 * data does not support it.
 */
export const AIRBORNE_RECENCY_SECONDS = 300;

/**
 * How far back to look for the segment, in seconds.
 *
 * 24 h matches `MAX_INTERVAL_SECONDS` in `validate.ts` and comfortably brackets
 * any single flight. A segment that would reach past it is truncated and
 * reported as `coverage-gap`, which is the honest description: we stopped
 * looking, so we did not observe a start.
 */
const SEGMENT_LOOKBACK_SECONDS = 24 * 60 * 60;

interface SegmentVector {
  ts: number;
  lon: number;
  lat: number;
  heading: number | null;
  on_ground: 0 | 1;
}

/** True when the point lies within {@link EDGE_PROXIMITY_DEGREES} of the box. */
export function isAtCoverageEdge(lon: number, lat: number): boolean {
  const d = EDGE_PROXIMITY_DEGREES;
  return (
    lat <= COVERAGE_BBOX.latMin + d ||
    lat >= COVERAGE_BBOX.latMax - d ||
    lon <= COVERAGE_BBOX.lonMin + d ||
    lon >= COVERAGE_BBOX.lonMax - d
  );
}

/**
 * How much of the heading must point across the edge to count as leaving.
 *
 * `cos(80°)` — the bearing has to be within 80° of the outward normal. A bare
 * sign test is not enough for two reasons: `Math.cos(90°)` is 6.1e-17 rather
 * than 0, so a due-east heading on the northern edge would test as *slightly
 * northward* and report a transcontinental cruise along the border as having
 * left the country; and a genuinely tangential track is flying along coverage,
 * not out of it.
 */
const OUTWARD_COMPONENT_MIN = Math.cos((80 * Math.PI) / 180);

/**
 * True when `heading` points out of the Bounding Box from `(lon, lat)`.
 *
 * A heading is a compass bearing in degrees, so its outward component is the
 * `sin`/`cos` projection against whichever edge is near. A null heading
 * (telemetry absent, not north — migration 0005) fails this test rather than
 * guessing.
 */
export function isHeadingOutward(
  lon: number,
  lat: number,
  heading: number | null,
): boolean {
  if (heading == null) return false;
  const rad = (heading * Math.PI) / 180;
  const north = Math.cos(rad);
  const east = Math.sin(rad);
  const d = EDGE_PROXIMITY_DEGREES;
  const m = OUTWARD_COMPONENT_MIN;
  if (lat >= COVERAGE_BBOX.latMax - d && north > m) return true;
  if (lat <= COVERAGE_BBOX.latMin + d && -north > m) return true;
  if (lon >= COVERAGE_BBOX.lonMax - d && east > m) return true;
  if (lon <= COVERAGE_BBOX.lonMin + d && -east > m) return true;
  return false;
}

/**
 * True when `heading` points into the Bounding Box from its edge.
 *
 * Deliberately not `!isHeadingOutward` — a track running *along* the edge is
 * neither entering nor leaving, and both tests must be able to say no. That
 * third answer is what keeps a border-hugging cruise from being captioned as
 * having flown in from abroad.
 */
export function isHeadingInward(
  lon: number,
  lat: number,
  heading: number | null,
): boolean {
  if (heading == null || !isAtCoverageEdge(lon, lat)) return false;
  // The reciprocal bearing points outward exactly when this one points in.
  return isHeadingOutward(lon, lat, (heading + 180) % 360);
}

function toIso(epochSeconds: number): string {
  return new Date(epochSeconds * 1000).toISOString().replace(/\.\d{3}Z$/, "Z");
}

/**
 * Resolves the Flight Segment containing an aircraft's most recent State
 * Vector — the live equivalent of "this flight, departure to arrival".
 *
 * Segmentation runs here rather than in the component or the agent so there is
 * exactly one answer to "which flight is this?". Two callers resolving it
 * independently could disagree by a poll, and event markers would then sit off
 * the drawn path.
 *
 * Returns `null` when the aircraft has no vectors at all in the lookback, or
 * has vectors but was never airborne in it — a parked aircraft has no segment,
 * and inventing a zero-length one would draw an empty map with a confident
 * caption.
 */
export async function queryFlightSegment(
  icao24: string,
): Promise<FlightSegment | null> {
  const address = assertIcao24(icao24);

  // One read: the tail of this aircraft's history, anchored on its own newest
  // vector rather than on the wall clock, so an aircraft last seen six hours
  // ago still resolves its final segment instead of returning empty.
  // `states` is ORDER BY (icao24, ts), so this stays a primary-key range read.
  const resultSet = await clickhouse().query({
    query: `
      SELECT
          toUnixTimestamp(ts) AS ts,
          lon,
          lat,
          heading,
          on_ground
      FROM states
      WHERE icao24 = {icao24: String}
        AND ts >= (
              SELECT max(ts) FROM states WHERE icao24 = {icao24: String}
            ) - toIntervalSecond({lookback: UInt32})
      ORDER BY ts ASC
    `,
    format: "JSONEachRow",
    query_params: { icao24: address, lookback: SEGMENT_LOOKBACK_SECONDS },
  });

  const rows = await resultSet.json<SegmentVector>();
  if (rows.length === 0) return null;

  // The latest airborne run: walk back from the newest vector, stopping at the
  // first thing that is not a continuation — a ground vector or a gap. Walking
  // back rather than forward means a day of earlier flights costs nothing.
  let end = -1;
  for (let i = rows.length - 1; i >= 0; i -= 1) {
    if (rows[i]!.on_ground === 0) {
      end = i;
      break;
    }
  }
  if (end === -1) return null; // observed, but never off the ground.

  let start = end;
  while (start > 0) {
    const prev = rows[start - 1]!;
    if (prev.on_ground === 1) break;
    if (rows[start]!.ts - prev.ts > MAX_SAMPLE_GAP_SECONDS) break;
    start -= 1;
  }

  const first = rows[start]!;
  const last = rows[end]!;
  const before = start > 0 ? rows[start - 1] : undefined;
  const after = end + 1 < rows.length ? rows[end + 1] : undefined;

  // The newest vector we hold for *any* aircraft. Distinguishes "this flight
  // is in progress" from "this flight's tail is missing" — without it, an
  // ingestion outage would be narrated as a fleet of aircraft still aloft.
  const coverageEnd = await queryLatestStateEpoch();

  const startCause: SegmentStartCause =
    before &&
    before.on_ground === 1 &&
    first.ts - before.ts <= MAX_SAMPLE_GAP_SECONDS
      ? "takeoff"
      : isHeadingInward(first.lon, first.lat, first.heading)
        ? "entered-coverage"
        : before === undefined && (await isOldestRetained(first.ts))
          ? "retention-start"
          : "coverage-gap";

  const endCause: SegmentEndCause =
    after &&
    after.on_ground === 1 &&
    after.ts - last.ts <= MAX_SAMPLE_GAP_SECONDS
      ? "landing"
      : coverageEnd != null && coverageEnd - last.ts <= AIRBORNE_RECENCY_SECONDS
        ? "airborne"
        : isHeadingOutward(last.lon, last.lat, last.heading)
          ? "left-coverage"
          : "coverage-gap";

  return {
    icao24: address,
    from: toIso(first.ts),
    // Exclusive end, and `assertInterval` requires from < to — so a
    // single-vector segment still names a legal half-open interval that
    // contains its one vector.
    to: toIso(last.ts + 1),
    startCause,
    endCause,
    vectorCount: end - start + 1,
  };
}

/** Newest State Vector on record, epoch seconds; null when `states` is empty. */
async function queryLatestStateEpoch(): Promise<number | null> {
  const resultSet = await clickhouse().query({
    // states_latest is a ReplacingMergeTree keyed on icao24, so this reads one
    // row per aircraft rather than scanning today's partition of `states`.
    query: `SELECT toUnixTimestamp(max(ts)) AS ts FROM states_latest`,
    format: "JSONEachRow",
  });
  const [row] = await resultSet.json<{ ts: number }>();
  return row && row.ts > 0 ? row.ts : null;
}

/**
 * True when `epoch` is at the very beginning of what Ingestion retains.
 *
 * The comparison is against the oldest vector held for *any* aircraft, with
 * one gap's tolerance: a segment that starts within a poll or two of the
 * record's own beginning was cut off by when we started looking.
 */
async function isOldestRetained(epoch: number): Promise<boolean> {
  const resultSet = await clickhouse().query({
    query: `SELECT toUnixTimestamp(min(ts)) AS ts FROM states`,
    format: "JSONEachRow",
  });
  const [row] = await resultSet.json<{ ts: number }>();
  if (!row || row.ts <= 0) return false;
  return epoch - row.ts <= MAX_SAMPLE_GAP_SECONDS;
}

/**
 * The human sentence for a segment's two ends.
 *
 * Lives beside the causes so the phrasing and the enum can never drift apart.
 * Every branch avoids the words "departure" and "arrival" unless a transition
 * was actually observed — that restraint is the whole point of the type.
 */
export function describeFlightSegment(segment: FlightSegment): string {
  const at = (iso: string) => iso.slice(11, 16) + "Z";
  const opening: Record<SegmentStartCause, string> = {
    takeoff: `Takeoff observed ${at(segment.from)}`,
    "entered-coverage": `Path enters the coverage area ${at(segment.from)}`,
    "coverage-gap": `Path begins mid-flight ${at(segment.from)} (no takeoff observed)`,
    "retention-start": `Path begins ${at(segment.from)}, where the record itself begins`,
  };
  const closing: Record<SegmentEndCause, string> = {
    landing: `landing observed ${at(segment.to)}`,
    "left-coverage": `path leaves the coverage area ${at(segment.to)}`,
    "coverage-gap": `observation ends ${at(segment.to)} (no landing observed)`,
    airborne: "still airborne",
  };
  return `${opening[segment.startCause]} → ${closing[segment.endCause]}`;
}
