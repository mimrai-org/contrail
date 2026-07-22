import { clickhouse } from "../client";
import { formatScanBadge, readScanStats, type ScanStats } from "../scan-stats";
import { EVENT_KINDS, type EventKind, type FlightEventRow } from "./flight-events";
import {
  assertBoundingBox,
  assertIntInRange,
  assertInterval,
  type BoundingBoxParams,
} from "./validate";

/**
 * Ranking: the live half of anomaly detection (spec §4).
 *
 * Detection is precomputed into `flight_events` by the detector task; ranking
 * deliberately is **not**. It runs per question because "strangest" is only
 * meaningful relative to a population and an interval, and both are chosen by
 * the person asking. Precomputing a rank would freeze one interpretation and
 * make the scan badge a lie — there would be nothing left to scan.
 */

/**
 * An Event plus its interpretation against the population it sits in.
 *
 * `FlightEventRow` is the stored fact; everything added here is computed live
 * and is only valid for the interval it was computed over.
 */
export interface RankedEvent extends FlightEventRow {
  /**
   * `|magnitude|` as a multiple of the median for its own kind in this
   * interval — 5.7 means "five and a half times the typical vertical rate
   * among aircraft that had one here".
   *
   * **Descriptive, within one kind only. Never a cross-kind ranking key.**
   * Being dimensionless makes it *look* cross-comparable, and it is not: each
   * kind's magnitudes are censored at its own detector threshold, so the
   * kinds have unrelated tail shapes and "5.7× typical" means something
   * different for a descent than for an orbit. It exists so the agent can say
   * "three times the typical orbit rate here" — a sentence that is only ever
   * uttered about one kind at a time.
   */
  timesTypical: number;
  /** The kind's median `|magnitude|` here — the denominator behind `timesTypical`. */
  typical: number;
  /**
   * Share of aircraft observed in this interval that this Event exceeds, as a
   * percentage.
   *
   * Phrased everywhere as "among aircraft observed in this window", never
   * "among comparable aircraft" — the dataset carries no aircraft type, so any
   * claim of comparability would be invented. See `peerAircraft` for the
   * denominator this is a share of.
   */
  percentile: number;
  /** Aircraft with at least one Event of this kind here — `percentile`'s numerator context. */
  kindAircraft: number;
}

export interface AnomalyRanking {
  events: RankedEvent[];
  /**
   * Every distinct aircraft seen in `states` over the interval — the
   * denominator behind `percentile`.
   *
   * All observed aircraft, not just those above the detectors' 2,500 m floor.
   * That is what makes "among aircraft observed in this window" literally
   * true, and it is the number to quote when someone asks "percentile of
   * what?". The altitude precondition is a separate disclosure the agent
   * makes; folding it in here would quietly redefine the phrase.
   */
  peerAircraft: number;
  scan: ScanStats;
  /** Pre-rendered badge, e.g. `6.4M positions scanned · 111 ms · ClickHouse`. */
  scanBadge: string;
}

export interface AnomalyRankingParams {
  /** Inclusive ISO 8601 start. */
  from: string;
  /** Exclusive ISO 8601 end. */
  to: string;
  /**
   * Restrict to one kind. Omit to get the top Events of **each** kind, ranked
   * within it — not one merged list, which would require a cross-kind order
   * that does not exist. See `queryAnomalyRanking`.
   */
  kind?: EventKind | null;
  /** Restrict to Events whose representative point falls inside this box. */
  bbox?: BoundingBoxParams | null;
  /**
   * Restrict to a single Event by id, keeping the whole peer population.
   *
   * This is how `explainAnomaly` gets its numbers: the percentile of one Event
   * only means anything against the population it was ranked in, so narrowing
   * must happen in the final filter and never in `peer` or `observed`.
   * Fetching the row on its own and recomputing a percentile beside it would
   * be a second implementation of this arithmetic, free to disagree with the
   * ranking that produced the claim.
   */
  eventId?: string | null;
  /** How many ranked Events to return **per kind**. Defaults to 10. */
  limit?: number;
  /**
   * Tables to rank over. Defaults to the real ones.
   *
   * Exists so ranking correctness can be asserted against a fixture population
   * small enough to work the percentile out by hand — the same reason
   * `rebuildFlightEvents` takes a `source`. Not an agent-facing parameter:
   * nothing in `packages/agent` passes it, and the names are validated as bare
   * identifiers below because ClickHouse cannot bind a table name as a query
   * parameter.
   */
  sources?: { events?: string; states?: string };
}

/**
 * Ten is the default because these rows reach the model's context, where they
 * compete with the component reference that OpenUI Lang generation needs
 * (ticket 09). Fifty ranked Events with full metadata crowds it out.
 */
const DEFAULT_LIMIT = 10;
const MAX_LIMIT = 50;

/**
 * A bare table identifier, optionally database-qualified.
 *
 * Table names are the one thing in this query that cannot be bound as a
 * parameter, so they are interpolated — and anything interpolated into SQL has
 * to be proven safe rather than trusted. The `sources` override is internal and
 * never reaches user or model input today; this guard is what keeps that true
 * if someone later wires it to something that does.
 */
const IDENTIFIER_RE = /^[A-Za-z_][A-Za-z0-9_]*(\.[A-Za-z_][A-Za-z0-9_]*)?$/;

function assertIdentifier(name: string, value: string): string {
  if (!IDENTIFIER_RE.test(value)) {
    throw new RangeError(
      `${name} must be a bare table identifier, got ${JSON.stringify(value)}`,
    );
  }
  return value;
}

/**
 * Ranks the Events overlapping `[from, to)` against the aircraft observed
 * alongside them.
 *
 * **Ranking is within a kind.** With `kind` given you get that kind's Events,
 * strongest first. With `kind` omitted you get the top `limit` of *each* kind
 * — three short lists, not one merged one.
 *
 * That is a deliberate refusal, and it survived an attempt to do otherwise.
 * Ordering a mixed-kind list needs a scalar that means the same thing for a
 * 198 °/min orbit and a 133 m/s descent, and the candidates disagree about
 * which of those is stranger: ratio-to-median and a MAD-based robust z-score
 * both crown the descent, by 5.7× and 61σ respectively, while raw magnitude
 * crowns the orbit. They disagree because each kind's magnitudes are censored
 * at its own detector threshold, so the bulk of every kind piles up just above
 * a different cutoff and the spreads are not commensurable. A number that
 * changes its answer with each defensible construction is not measuring
 * anything; presenting one as "the strangest" would be the dishonest half of a
 * system whose entire worth is being grounded.
 *
 * So the agent gets three defensible findings and narrates them — "the most
 * extreme orbit was X, the steepest descent Y" — which is also just a better
 * answer than a single fabricated winner. `percentile` remains comparable
 * across kinds, because it is a share of one shared population rather than a
 * transformation of incommensurable units.
 *
 * The peer population comes from `states` rather than `flight_events`: a
 * percentile computed only over aircraft that already triggered a detector
 * would answer "how extreme among the extreme", which is both a far weaker
 * claim and an unintuitive one. Scanning `states` is also what makes the badge
 * worth showing — it is a genuine multi-million-row scan, not a lookup.
 *
 * Aircraft with no Event of a kind rank below every Event of that kind, which
 * is why the numerator starts at `(observed - kindAircraft)`. They are not
 * excluded: "did nothing unusual" is a real and very common observation, and
 * dropping it would inflate every percentile.
 */
export async function queryAnomalyRanking({
  from,
  to,
  kind,
  bbox,
  eventId,
  limit = DEFAULT_LIMIT,
  sources,
}: AnomalyRankingParams): Promise<AnomalyRanking> {
  const { fromEpoch, toEpoch } = assertInterval(from, to);
  assertIntInRange("limit", limit, 1, MAX_LIMIT);
  if (kind != null && !EVENT_KINDS.includes(kind)) {
    throw new RangeError(
      `kind must be one of ${EVENT_KINDS.join(", ")}, got ${JSON.stringify(kind)}`,
    );
  }
  if (bbox != null) assertBoundingBox(bbox);

  const eventsTable = assertIdentifier("sources.events", sources?.events ?? "flight_events");
  const statesTable = assertIdentifier("sources.states", sources?.states ?? "states");

  const resultSet = await clickhouse().query({
    query: rankingSql(eventsTable, statesTable),
    format: "JSONEachRow",
    query_params: {
      fromEpoch,
      toEpoch,
      kind: kind ?? "",
      eventId: eventId ?? "",
      limit,
      // A bbox covering everything is equivalent to no bbox, so absence needs
      // no separate branch in the SQL.
      latMin: bbox?.latMin ?? -90,
      latMax: bbox?.latMax ?? 90,
      lonMin: bbox?.lonMin ?? -180,
      lonMax: bbox?.lonMax ?? 180,
    },
  });

  // Before json(): the headers are what carry the statistics, and consuming
  // the stream first makes it easy to lose the ResultSet that holds them.
  const scan = readScanStats(resultSet);
  const rows = await resultSet.json<RankedRow>();

  return {
    events: rows.map(toRankedEvent),
    // Constant across rows; 0 when the interval caught no traffic at all.
    peerAircraft: rows[0]?.peer_aircraft ?? 0,
    scan,
    // "positions": the scan is dominated by `states`, one row per position
    // report. Naming the unit is what makes the badge a statement rather than
    // a number.
    scanBadge: formatScanBadge(scan, "positions"),
  };
}

/** Wire shape — snake_case, matching `JSONEachRow` and `FlightEventRow`. */
interface RankedRow extends FlightEventRow {
  times_typical: number;
  typical: number;
  percentile: number;
  kind_aircraft: number;
  peer_aircraft: number;
}

function toRankedEvent(row: RankedRow): RankedEvent {
  // `peer_aircraft` is deliberately dropped: it is identical on every row, and
  // repeating it per Event would both waste model context and invite the agent
  // to read it as a per-Event figure. It surfaces once, on the ranking.
  const {
    kind_aircraft: kindAircraft,
    times_typical: timesTypical,
    peer_aircraft,
    ...event
  } = row;
  void peer_aircraft;
  return { ...event, kindAircraft, timesTypical };
}

/**
 * `peer` collapses each aircraft to its single strongest Event per kind before
 * anything is compared. Without that collapse an aircraft orbiting for an hour
 * would contribute a dozen rows to its own peer population and depress its own
 * percentile — the more anomalous the behaviour, the more it would hide itself.
 *
 * `bests` is carried as an array and searched with `arrayCount` rather than
 * joined: it holds one entry per aircraft-with-an-event (a few hundred over
 * the demo Window), so the scan cost is entirely in `observed`, where it
 * belongs and where it is honest.
 */
const rankingSql = (eventsTable: string, statesTable: string) => `
WITH
    -- One row per Event identity (kind, icao24, started_at), keeping the most
    -- complete measurement (max ended_at). This is the read-side dedup for the
    -- retained history: detection re-emits an Event on every overlapping run,
    -- and a manoeuvre truncated at one run's leading edge is re-recorded whole
    -- by a later run. Done explicitly, not with FINAL — ClickHouse Cloud's
    -- SharedMergeTree rejects FINAL, and this is also correct between background
    -- merges and regardless of the table's engine.
    events AS (
        SELECT icao24, callsign, kind, started_at, ended_at, magnitude, lon, lat, alt_m, points, event_id
        FROM ${eventsTable}
        WHERE started_at <  toDateTime({toEpoch: UInt32})
          AND ended_at   >= toDateTime({fromEpoch: UInt32})
        ORDER BY ended_at DESC
        LIMIT 1 BY kind, icao24, started_at
    ),
    peer AS (
        SELECT kind, icao24, max(abs(magnitude)) AS best
        FROM events
        GROUP BY kind, icao24
    ),
    peer_by_kind AS (
        SELECT
            kind,
            groupArray(best) AS bests,
            count() AS kind_aircraft,
            median(best) AS typical
        FROM peer
        GROUP BY kind
    ),
    observed AS (
        SELECT uniqExact(icao24) AS aircraft
        FROM ${statesTable}
        WHERE ts >= toDateTime({fromEpoch: UInt32})
          AND ts <  toDateTime({toEpoch: UInt32})
    )
SELECT
    e.event_id AS event_id,
    e.icao24 AS icao24,
    e.callsign AS callsign,
    e.kind AS kind,
    toUnixTimestamp(e.started_at) AS started_at,
    toUnixTimestamp(e.ended_at) AS ended_at,
    e.magnitude AS magnitude,
    e.lon AS lon,
    e.lat AS lat,
    e.alt_m AS alt_m,
    e.points AS points,
    obs.aircraft AS peer_aircraft,
    pk.kind_aircraft AS kind_aircraft,
    round(pk.typical, 4) AS typical,
    round(abs(e.magnitude) / pk.typical, 4) AS times_typical,
    round(100 * (
        (obs.aircraft - pk.kind_aircraft)
        + arrayCount(b -> b < abs(e.magnitude), pk.bests)
    ) / obs.aircraft, 4) AS percentile
FROM events AS e
INNER JOIN peer_by_kind pk ON pk.kind = e.kind
CROSS JOIN observed obs
WHERE ({kind: String} = '' OR e.kind = {kind: String})
  AND ({eventId: String} = '' OR e.event_id = {eventId: String})
  AND e.lat >= {latMin: Float64} AND e.lat <= {latMax: Float64}
  AND e.lon >= {lonMin: Float64} AND e.lon <= {lonMax: Float64}
-- Within a kind, ordering by |magnitude| and by times_typical are the same
-- ordering (one shared denominator), so magnitude is used: it is the stored
-- fact, and it cannot be mistaken for a cross-kind score.
--
-- LIMIT n BY kind caps each kind independently, which is what makes the
-- kind-omitted call return three short lists rather than one merged one. With
-- a kind filtered in the WHERE clause it degenerates to a plain LIMIT, so one
-- clause covers both callers.
ORDER BY e.kind ASC, abs(e.magnitude) DESC
LIMIT {limit: UInt32} BY e.kind
`;
