import { clickhouse } from "../client";
import { formatScanBadge, readScanStats, type ScanStats } from "../scan-stats";
import { EVENT_KINDS, type EventKind, type FlightEventRow } from "./flight-events";
import { assertIcao24, assertInterval } from "./validate";

/**
 * The Events belonging to one aircraft's Trajectory.
 *
 * Kept out of `flight-events.ts` on purpose: that module is the contract the
 * detectors, the detection task and the ranking query all share, and it stays
 * types-only. This is a read, and reads belong with the question being asked —
 * here, "what happened on this path, so the Trajectory can mark it".
 *
 * Not the ranking query (ticket 10). No percentiles, no peer population: these
 * Events are already scoped to one aircraft, so ordering them by anything but
 * time would put a marker sequence out of order with the path it annotates.
 */

export interface FlightEventsParams {
  icao24: string;
  /** Inclusive ISO 8601 start — the same interval the Trajectory was read over. */
  from: string;
  /** Exclusive ISO 8601 end. */
  to: string;
  /** Restrict to one kind. Omit for all three. */
  kind?: EventKind | null;
}

/**
 * Events overlapping `[from, to)` for one aircraft, ordered by start.
 *
 * **Overlapping**, not contained: an Event is an interval, and an orbit that
 * began before the Trajectory's start is still visible on the drawn path. A
 * containment test would silently drop exactly the long behaviours the
 * detectors exist to find.
 *
 * `flight_events` is `ORDER BY (kind, started_at, icao24)`, so filtering on
 * `icao24` alone is not a primary-key prefix — this is a scan, narrowed only by
 * the `started_at` range in the WHERE. Cheap at Event volumes: even with the
 * retained history growing (ReplacingMergeTree, migration 0016), detected Events
 * accrue at hundreds-per-day, so the table stays small enough that the dedup
 * pass and range scan cost less than an index would. Revisit if that stops.
 */
export interface EventExtent {
  /** Earliest retained event's start, ISO 8601 UTC. */
  from: string;
  /** Latest retained event's end, ISO 8601 UTC. */
  to: string;
}

/**
 * The span the retained event history actually covers: `min(started_at)` to
 * `max(ended_at)`, or `null` when no events exist yet.
 *
 * This is what bounds the analyst's answerable range now that events accumulate
 * rather than living in a fixed window — it grows from whenever detection first
 * ran up to the most recent completed manoeuvre. The window-check guard and the
 * system prompt both read it so "I have no event data for that period" is only
 * ever said about a period genuinely outside what we've observed, not about a
 * quiet stretch inside it.
 *
 * No FINAL: min/max over every row already give the true outer bounds — a
 * duplicate truncated row cannot push `min(started_at)` earlier or (being the
 * shorter of the pair) `max(ended_at)` later than the complete row does.
 */
export async function queryEventExtent(): Promise<EventExtent | null> {
  const resultSet = await clickhouse().query({
    query: `
      SELECT
          toUnixTimestamp(min(started_at)) AS from_epoch,
          toUnixTimestamp(max(ended_at))   AS to_epoch,
          count() AS n
      FROM flight_events
    `,
    format: "JSONEachRow",
  });
  const [row] = await resultSet.json<{
    from_epoch: number;
    to_epoch: number;
    n: string;
  }>();
  // count() guards the empty table, where min/max come back as the 1970 epoch.
  if (!row || Number(row.n) === 0) return null;
  return {
    from: new Date(row.from_epoch * 1000).toISOString(),
    to: new Date(row.to_epoch * 1000).toISOString(),
  };
}

/**
 * The Events plus the provenance of the read that found them.
 *
 * Only the `withScan` overload returns this. The Trajectory marker fetch keeps
 * the bare rows it has always serialised — markers annotate a picture, and a
 * badge belongs with a sentence the agent is presenting, not on the wire to
 * the map.
 */
export interface FlightEventsResult {
  /** The same rows the bare call returns, ordered by start. */
  events: FlightEventRow[];
  scan: ScanStats;
  /** Pre-rendered badge, e.g. `412 events scanned · 3 ms · ClickHouse`. */
  scanBadge: string;
}

export async function queryFlightEvents(
  params: FlightEventsParams,
): Promise<FlightEventRow[]>;
export async function queryFlightEvents(
  params: FlightEventsParams,
  opts: { withScan: true },
): Promise<FlightEventsResult>;
export async function queryFlightEvents(
  { icao24, from, to, kind }: FlightEventsParams,
  { withScan = false }: { withScan?: boolean } = {},
): Promise<FlightEventRow[] | FlightEventsResult> {
  const address = assertIcao24(icao24);
  const { fromEpoch, toEpoch } = assertInterval(from, to);
  if (kind != null && !EVENT_KINDS.includes(kind)) {
    throw new RangeError(
      `kind must be one of ${EVENT_KINDS.join(", ")}, got ${JSON.stringify(kind)}`,
    );
  }

  const resultSet = await clickhouse().query({
    query: `
      SELECT
          event_id,
          icao24,
          callsign,
          kind,
          toUnixTimestamp(started_at) AS started_at,
          toUnixTimestamp(ended_at) AS ended_at,
          magnitude,
          lon,
          lat,
          alt_m,
          points
      FROM (
          -- Dedup the retained history to one row per Event identity, keeping
          -- the most complete (max ended_at). Explicit rather than FINAL: no
          -- merge is paid at read time, and this is correct between merges and
          -- on any engine.
          SELECT icao24, callsign, kind, started_at, ended_at, magnitude, lon, lat, alt_m, points, event_id
          FROM flight_events
          WHERE icao24 = {icao24: String}
            AND started_at <  toDateTime({toEpoch: UInt32})
            AND ended_at   >= toDateTime({fromEpoch: UInt32})
            AND ({kind: String} = '' OR kind = {kind: String})
          ORDER BY ended_at DESC
          LIMIT 1 BY kind, icao24, started_at
      )
      ORDER BY started_at ASC
    `,
    format: "JSONEachRow",
    query_params: { icao24: address, fromEpoch, toEpoch, kind: kind ?? "" },
  });

  // Before json(): the headers are what carry the statistics, and consuming
  // the stream first makes it easy to lose the ResultSet that holds them.
  const scan = readScanStats(resultSet);
  const events = await resultSet.json<FlightEventRow>();
  if (!withScan) return events;

  return {
    events,
    scan,
    // "events": this read walks `flight_events`, one row per detected Event.
    // Honest about its size — it is the dedup pass over retained history, not
    // the multi-million-row `states` scan detection already paid.
    scanBadge: formatScanBadge(scan, "events"),
  };
}
