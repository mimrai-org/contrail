import { clickhouse } from "../client";
import { formatScanBadge, readScanStats, type ScanStats } from "../scan-stats";
import { AIRBORNE_RECENCY_SECONDS } from "./flight-segment";

/**
 * Callsign → transponder address, over `states`.
 *
 * This exists because nothing else did. A `Trajectory` is addressed by
 * `icao24`, users speak in callsigns, and for a while the only tool whose
 * result carried both was `findAnomalies` — so the agent learned to rank
 * rarity in order to look up an address, and aircraft that had done nothing
 * unusual could not be drawn at all (ADR-0009). Clicks now carry their own
 * address; this closes the typed case.
 *
 * Deliberately reads `states` and returns nothing about rarity. An address
 * lookup that also ranked would re-create the coupling in the other direction.
 */

/**
 * A callsign is a radio identifier, not a key. It is reused across days and
 * occasionally flown by two aircraft at once, so this returns *candidates* and
 * the caller decides — silently picking the newest would answer a question
 * about one aircraft with facts about another.
 */
export interface AircraftMatch {
  icao24: string;
  /** The callsign as transmitted, trimmed. */
  callsign: string;
  /** ISO 8601 UTC of the aircraft's most recent State Vector under this callsign. */
  lastSeen: string;
  /** ISO 8601 UTC of the earliest State Vector under this callsign in the lookback. */
  firstSeen: string;
  /**
   * True when the last vector is recent enough to still be in the air — the
   * same recency rule a Flight Segment uses to decide it has no end yet.
   */
  airborne: boolean;
  /** State Vectors seen under this callsign, a rough confidence signal. */
  vectorCount: number;
}

/**
 * The candidates plus the provenance of the search that produced them.
 *
 * The scan is part of the answer, not decoration: "no aircraft under this
 * callsign" is a claim about a week of position reports, and the badge is what
 * lets it be presented as searched rather than merely absent.
 */
export interface ResolveAircraftResult {
  /** Candidates, most recently seen first. Empty when the callsign was never observed. */
  matches: AircraftMatch[];
  scan: ScanStats;
  /** Pre-rendered badge, e.g. `41.3M positions scanned · 210 ms · ClickHouse`. */
  scanBadge: string;
}

export interface ResolveAircraftParams {
  callsign: string;
  /**
   * How far back to look, in seconds. Defaults to a week — long enough for
   * "the flight I saw yesterday", short enough that a daily-repeated callsign
   * does not return a month of distinct aircraft.
   */
  lookbackSeconds?: number;
  /** Candidates to return, most recently seen first. */
  limit?: number;
}

const DEFAULT_LOOKBACK_SECONDS = 7 * 24 * 60 * 60;
const MAX_LOOKBACK_SECONDS = 30 * 24 * 60 * 60;
const DEFAULT_LIMIT = 5;
const MAX_LIMIT = 20;

/** Callsigns are 8 chars of uppercase alphanumerics, space-padded on the wire. */
const CALLSIGN_RE = /^[A-Z0-9]{2,8}$/;

/**
 * Validates a callsign and returns it uppercased and trimmed.
 *
 * Ingestion writes the transmitted value, which is space-padded to eight
 * characters; matching is done on the trimmed form so a caller never has to
 * know that. Rejecting loudly here keeps a hex address passed by mistake from
 * scanning a week of data to return nothing.
 */
export function assertCallsign(value: unknown): string {
  const normalised =
    typeof value === "string" ? value.trim().toUpperCase() : undefined;
  if (normalised === undefined || !CALLSIGN_RE.test(normalised)) {
    throw new RangeError(
      `callsign must be 2-8 alphanumeric characters, got ${JSON.stringify(value)}`,
    );
  }
  return normalised;
}

function toIso(epochSeconds: number): string {
  return new Date(epochSeconds * 1000).toISOString().replace(/\.\d{3}Z$/, "Z");
}

/**
 * The aircraft that have flown under a callsign recently, most recent first.
 *
 * Returns no matches when the callsign was never observed — which is a fact
 * about coverage, not about the aircraft, and the caller must say so rather
 * than reporting that no such flight exists.
 */
export async function resolveAircraft({
  callsign,
  lookbackSeconds = DEFAULT_LOOKBACK_SECONDS,
  limit = DEFAULT_LIMIT,
}: ResolveAircraftParams): Promise<ResolveAircraftResult> {
  const target = assertCallsign(callsign);
  if (
    !Number.isInteger(lookbackSeconds) ||
    lookbackSeconds < 1 ||
    lookbackSeconds > MAX_LOOKBACK_SECONDS
  ) {
    throw new RangeError(
      `lookbackSeconds must be an integer in [1, ${MAX_LOOKBACK_SECONDS}], got ${lookbackSeconds}`,
    );
  }
  if (!Number.isInteger(limit) || limit < 1 || limit > MAX_LIMIT) {
    throw new RangeError(
      `limit must be an integer in [1, ${MAX_LIMIT}], got ${limit}`,
    );
  }

  const resultSet = await clickhouse().query({
    // `states` is ORDER BY (icao24, ts), so a callsign predicate cannot use the
    // primary key — this is a partition scan bounded by the lookback, which is
    // why the lookback is capped rather than open-ended. Grouping by icao24
    // collapses thousands of vectors to one row per aircraft in the server.
    query: `
      SELECT
          icao24,
          toUnixTimestamp(max(ts)) AS last_seen,
          toUnixTimestamp(min(ts)) AS first_seen,
          count() AS vector_count
      FROM states
      WHERE ts >= now() - toIntervalSecond({lookback: UInt32})
        AND trimBoth(callsign) = {callsign: String}
      GROUP BY icao24
      ORDER BY last_seen DESC
      LIMIT {limit: UInt32}
    `,
    format: "JSONEachRow",
    query_params: { callsign: target, lookback: lookbackSeconds, limit },
  });

  // Before json(): the headers are what carry the statistics, and consuming
  // the stream first makes it easy to lose the ResultSet that holds them.
  const scan = readScanStats(resultSet);
  const rows = await resultSet.json<{
    icao24: string;
    last_seen: number;
    first_seen: number;
    vector_count: string | number;
  }>();

  const nowEpoch = Math.floor(Date.now() / 1000);
  return {
    matches: rows.map((row) => ({
      icao24: row.icao24,
      callsign: target,
      lastSeen: toIso(row.last_seen),
      firstSeen: toIso(row.first_seen),
      airborne: nowEpoch - row.last_seen <= AIRBORNE_RECENCY_SECONDS,
      vectorCount: Number(row.vector_count),
    })),
    scan,
    // "positions": rows in `states` are position reports, the same table and
    // the same unit the ranking's badge uses.
    scanBadge: formatScanBadge(scan, "positions"),
  };
}
