/**
 * The three kinematic detectors (spec §5, ticket 05).
 *
 * Each one turns raw State Vectors into **Events** — kinematic facts, not
 * Anomalies. They emit exactly the `flight_events` column shape, so ticket 06
 * wraps them in `INSERT INTO <staging> (...) SELECT ...` without reshaping.
 *
 * ## Why these three, and not signal dropout
 *
 * Trajectory fragmentation and signal dropout are deliberately **rejected** as
 * detectors. At a p50 inter-vector gap of 25 s and p90 of 44 s, gaps are the
 * normal condition of OpenSky data: they describe receiver coverage, not
 * aircraft behaviour. Presenting a coverage hole as an anomaly would be false.
 *
 * ## Why every threshold is a named constant with a reason
 *
 * A naive cumulative-turn detector was run over the Window and its top 15 were
 * all junk: 400–700 points, five continuous hours, boxed inside 0.1–0.4° of
 * lat/lon, at 65–1,500 m — helicopters, flight-school circuits, banner tows.
 * The worst (`aae9af`/N802E) accumulated 43,501°: 120 complete circles at
 * 290 m. Every constant below exists to answer a "why that number?" question
 * out loud rather than to hide one.
 */

import { clickhouse } from "../client";
import type { EventKind } from "./flight-events";
import { assertInterval } from "./validate";

/**
 * Longest gap between two State Vectors that still counts as one continuous
 * observation. 120 s is ~5× the p50 cadence and ~3× the p90, so a normal
 * sampling jitter stays inside one session while a real coverage hole splits
 * it. Deltas across a hole are not measurements of the aircraft; they are
 * measurements of the receiver network.
 *
 * **The guard is not optional.** `lagInFrame` returns the `DateTime` default —
 * epoch 0 — for the first row of every partition, so an unguarded delta
 * evaluates to ~1.78e9 seconds and dominates any max or sum. This cost one
 * withdrawn ticket already (see ticket 01). Do not remove it while debugging.
 */
export const MAX_SAMPLE_GAP_SECONDS = 120;

/**
 * Altitude floor shared by the orbit and sharp-turn detectors, in metres.
 *
 * This is a **stated precondition, not a magic number**: below 2,500 m the
 * population is rotorcraft, flight-school circuits, banner tows and survey
 * aircraft, all of which turn hard and orbit for hours as their normal job.
 * Above it, the same queries return aircraft doing something unusual. It
 * follows that these detectors are explicitly scoped to higher-altitude
 * behaviour — a real limitation, and a much better answer to "why 2,500 m?"
 * than silence.
 */
export const ALTITUDE_FLOOR_M = 2500;

export const ORBIT = {
  /**
   * Duration band, seconds. Under 10 minutes a turn is a course change, not an
   * orbit. Over 90 minutes the aircraft is doing its job — a survey grid, a
   * tanker track — rather than behaving unusually.
   *
   * The upper bound is measured against what the query interval can SEE, not
   * against the flight. Ask for one hour of a five-hour orbiter and you get a
   * one-hour orbit, correctly reported and inside the band. That is why
   * detection runs over the whole Window (ticket 06) rather than in slices:
   * a sliced rebuild would resurrect exactly the population this band exists
   * to exclude.
   */
  minDurationSeconds: 10 * 60,
  maxDurationSeconds: 90 * 60,
  /**
   * Two complete circles. A transit cannot accumulate this much heading change
   * by accident; a hold cannot avoid it.
   */
  minTotalTurnDegrees: 720,
  /**
   * Lateral bounding box, degrees, on both axes. An orbit is by definition
   * confined: it goes nowhere. A jet transiting for 40 minutes covers several
   * degrees, so 1.0° separates "circling here" from "turning en route".
   * Measured over the Window this drops 14 of 127 candidates and touches none
   * of the top of the ranking.
   */
  maxBoxDegrees: 1.0,
} as const;

export const VERTICAL_RATE = {
  /**
   * Metres per second. p99 of |vertical_rate| over the Window is 15 m/s and
   * p99.9 is 21.5, so 20 m/s (~3,900 ft/min) is the knee: airline climb and
   * descent profiles sit below it, and what remains is the top ~0.24% of
   * vectors.
   */
  thresholdMps: 20,
  /** Two consecutive intervals of it — a spike on one vector is telemetry. */
  minPoints: 3,
  /** Seconds. Shorter than this is an instant, not a sustained rate. */
  minDurationSeconds: 60,
  /**
   * The barometric cross-check. `vertical_rate` is a reported field and can
   * stick or spike; `baro_altitude` moving in the same direction at at least
   * half the reported rate is independent evidence that the aircraft actually
   * went there. A run whose altitude did not move is a sensor fault, and
   * publishing it as an Event would be publishing a lie about an aircraft.
   */
  baroAgreementFraction: 0.5,
} as const;

export const SHARP_TURN = {
  /**
   * Degrees per second. A standard rate turn is 3°/s and is what every airliner
   * does; p99 over the Window is 4.2°/s. 6°/s is twice standard rate, above
   * p99.9, and is a genuine hard bank.
   */
  thresholdDegPerSecond: 6,
  /**
   * Seconds. The lower bound rejects the wraparound artifact: a 178° "turn"
   * across a 1–2 s gap is heading jitter, and 178° is exactly what the
   * wraparound formula returns when it cannot tell a reversal from noise. The
   * upper bound keeps the rate honest — a 60 s delta already averages away
   * whatever happened in between.
   */
  minDeltaSeconds: 5,
  maxDeltaSeconds: 60,
  /**
   * Metres per second (~200 kt). Heading is close to meaningless at low
   * airspeed: a helicopter can pivot on the spot, and its transponder duly
   * reports 35°/s. Requiring the aircraft to be moving scopes this detector to
   * fixed-wing flight, where a heading rate is a manoeuvre.
   */
  minVelocityMps: 100,
  /** Two consecutive intervals above threshold — a sustained bank, not one sample. */
  minPoints: 2,
} as const;

/**
 * One detected Event, in the `flight_events` shape minus the derived
 * `event_id` (which the table materialises on insert).
 */
export interface DetectedEvent {
  icao24: string;
  callsign: string;
  kind: EventKind;
  /** Epoch in UTC seconds. */
  started_at: number;
  /** Epoch in UTC seconds. */
  ended_at: number;
  /** See MAGNITUDE_UNITS — meaningless without its kind. */
  magnitude: number;
  lon: number;
  lat: number;
  alt_m: number | null;
  points: number;
}

export interface DetectorParams {
  /** Inclusive ISO 8601 start. */
  from: string;
  /** Exclusive ISO 8601 end. */
  to: string;
  /**
   * Table to read State Vectors from. `states` in production; the tests point
   * it at a fixture table, which is the only reason it is a parameter.
   * Interpolated into SQL, so it is validated as a bare identifier — it is
   * never user input.
   */
  source?: string;
}

const IDENTIFIER_RE = /^[A-Za-z_][A-Za-z0-9_]*$/;

function assertIdentifier(source: string): string {
  if (!IDENTIFIER_RE.test(source)) {
    throw new RangeError(`source must be a bare SQL identifier, got ${JSON.stringify(source)}`);
  }
  return source;
}

/**
 * Heading delta with correct 360° wraparound, in degrees, always in [0, 180].
 *
 * `+540` before the modulo is what makes this work in ClickHouse: `%` takes the
 * sign of its dividend, so a raw `(h - prev) % 360` on a north crossing
 * (350° → 10°, a 20° right turn) yields -340 and then a bogus 340° turn. The
 * raw difference is bounded by ±360, so adding 540 lands it in [180, 900] —
 * always positive — and `- 180` recentres it on zero.
 *
 * The cost is that a change is always read as the shorter way round: at 25 s
 * sampling a genuine 200° turn reads as 160°. That under-reports rather than
 * inventing, which is the right direction to be wrong in.
 */
const TURN_DEGREES = "abs(((heading - lagInFrame(heading) OVER w) + 540) % 360 - 180)";

/** Seconds since the previous State Vector for this aircraft. See MAX_SAMPLE_GAP_SECONDS. */
const DELTA_SECONDS = "dateDiff('second', lagInFrame(ts) OVER w, ts)";

/**
 * Session id: a running count of coverage holes, so rows of one aircraft
 * separated by a gap fall into different groups. The first row of each
 * partition starts a session for free — its `dt` is the epoch-0 artifact,
 * which is > MAX_SAMPLE_GAP_SECONDS.
 */
const SESSION_ID =
  `sum(dt > ${MAX_SAMPLE_GAP_SECONDS}) OVER ` +
  "(PARTITION BY icao24 ORDER BY ts ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW)";

/** Callsign of the aircraft, ignoring the blank vectors OpenSky interleaves. */
const CALLSIGN = "anyIf(trimBoth(callsign), trimBoth(callsign) != '')";

/**
 * **Orbit** — sustained circling.
 *
 * `magnitude` is degrees of turn per MINUTE, not cumulative degrees. That
 * normalisation is the whole point: cumulative degrees lets a five-hour
 * orbiter win on endurance alone, which is exactly how the naive version
 * surfaced 120 circles of banner-towing at 290 m.
 *
 * Representative point is the centroid, because the meaningful location of an
 * orbit is what it is circling, not where it happened to begin.
 */
export function orbitDetectorSql(source = "states"): string {
  const table = assertIdentifier(source);
  return `
    WITH
      deltas AS (
        SELECT
            icao24,
            callsign,
            ts,
            lon,
            lat,
            baro_altitude,
            ${DELTA_SECONDS} AS dt,
            ${TURN_DEGREES} AS turn_deg
        FROM ${table}
        WHERE ts >= toDateTime({fromEpoch: UInt32})
          AND ts <  toDateTime({toEpoch: UInt32})
          AND on_ground = 0
        WINDOW w AS (PARTITION BY icao24 ORDER BY ts)
      ),
      sessions AS (
        SELECT *, ${SESSION_ID} AS session FROM deltas
      ),
      candidates AS (
        SELECT
            icao24,
            ${CALLSIGN} AS callsign,
            min(ts) AS started_at,
            max(ts) AS ended_at,
            dateDiff('second', min(ts), max(ts)) AS duration_s,
            -- Deltas spanning a coverage hole are dropped from the sum, never
            -- summed as if the aircraft turned through them.
            sumIf(turn_deg, dt BETWEEN 1 AND ${MAX_SAMPLE_GAP_SECONDS}) AS total_turn,
            avg(lon) AS lon_rep,
            avg(lat) AS lat_rep,
            avg(baro_altitude) AS alt_avg,
            -- min(), not avg(): the precondition is that the WHOLE orbit is
            -- above the floor, so a descent dipping into circuit traffic is
            -- not counted as if it had stayed up there.
            min(baro_altitude) AS alt_min,
            max(lat) - min(lat) AS box_lat,
            max(lon) - min(lon) AS box_lon,
            toUInt32(count()) AS points
        FROM sessions
        GROUP BY icao24, session
      )
    SELECT
        icao24,
        callsign,
        'orbit' AS kind,
        started_at,
        ended_at,
        toFloat32(total_turn / (duration_s / 60)) AS magnitude,
        lon_rep AS lon,
        lat_rep AS lat,
        toNullable(toFloat32(alt_avg)) AS alt_m,
        points
    FROM candidates
    WHERE duration_s BETWEEN ${ORBIT.minDurationSeconds} AND ${ORBIT.maxDurationSeconds}
      AND total_turn > ${ORBIT.minTotalTurnDegrees}
      AND alt_min > ${ALTITUDE_FLOOR_M}
      AND box_lat <= ${ORBIT.maxBoxDegrees}
      AND box_lon <= ${ORBIT.maxBoxDegrees}
  `;
}

/**
 * **Vertical rate** — sustained abnormal climb or descent.
 *
 * `magnitude` is signed metres per second (negative = descent), so the sign
 * carries the direction and the UI never has to guess it from a separate field.
 *
 * Runs are grouped by direction as well as by session: a climb immediately
 * followed by a descent is two Events, because it is two manoeuvres.
 */
export function verticalRateDetectorSql(source = "states"): string {
  const table = assertIdentifier(source);
  const direction =
    `multiIf(vertical_rate > ${VERTICAL_RATE.thresholdMps}, 1, ` +
    `vertical_rate < -${VERTICAL_RATE.thresholdMps}, -1, 0)`;
  return `
    WITH
      deltas AS (
        SELECT
            icao24,
            callsign,
            ts,
            lon,
            lat,
            baro_altitude,
            vertical_rate,
            ${DELTA_SECONDS} AS dt,
            ${direction} AS dir,
            lagInFrame(${direction}) OVER w AS prev_dir
        FROM ${table}
        WHERE ts >= toDateTime({fromEpoch: UInt32})
          AND ts <  toDateTime({toEpoch: UInt32})
          AND on_ground = 0
          AND vertical_rate IS NOT NULL
          -- No barometric altitude means no cross-check, and an uncrossed
          -- check is not evidence. Dropped rather than trusted.
          AND baro_altitude IS NOT NULL
        WINDOW w AS (PARTITION BY icao24 ORDER BY ts)
      ),
      runs AS (
        SELECT
            *,
            sum(dt > ${MAX_SAMPLE_GAP_SECONDS} OR dir != prev_dir) OVER
              (PARTITION BY icao24 ORDER BY ts ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW)
              AS run_id
        FROM deltas
      ),
      candidates AS (
        SELECT
            icao24,
            ${CALLSIGN} AS callsign,
            any(dir) AS direction,
            min(ts) AS started_at,
            max(ts) AS ended_at,
            dateDiff('second', min(ts), max(ts)) AS duration_s,
            avg(vertical_rate) AS vr_mean,
            -- Where the manoeuvre began: an Event marker belongs at the point
            -- the behaviour started, not at the average of a 4 km descent.
            argMin(lon, ts) AS lon_rep,
            argMin(lat, ts) AS lat_rep,
            argMin(baro_altitude, ts) AS alt_start,
            (argMax(baro_altitude, ts) - argMin(baro_altitude, ts))
              / greatest(dateDiff('second', min(ts), max(ts)), 1) AS baro_rate,
            toUInt32(count()) AS points
        FROM runs
        GROUP BY icao24, run_id
      )
    SELECT
        icao24,
        callsign,
        'vertical_rate' AS kind,
        started_at,
        ended_at,
        toFloat32(vr_mean) AS magnitude,
        lon_rep AS lon,
        lat_rep AS lat,
        toNullable(toFloat32(alt_start)) AS alt_m,
        points
    FROM candidates
    WHERE direction != 0
      AND points >= ${VERTICAL_RATE.minPoints}
      AND duration_s >= ${VERTICAL_RATE.minDurationSeconds}
      -- The barometric cross-check: altitude moved the same way, and by at
      -- least half as much as the reported rate claims.
      AND sign(baro_rate) = direction
      AND abs(baro_rate) >= ${VERTICAL_RATE.thresholdMps * VERTICAL_RATE.baroAgreementFraction}
  `;
}

/**
 * **Sharp turn** — a hard bank over a short interval.
 *
 * Nearly free once the orbit detector's heading lag exists; the difference is
 * that this one is a rate, not an accumulation. `magnitude` is degrees per
 * SECOND, and the Event is the peak of the run rather than its mean, because
 * the question a sharp turn answers is how hard, not how long.
 */
export function sharpTurnDetectorSql(source = "states"): string {
  const table = assertIdentifier(source);
  return `
    WITH
      deltas AS (
        SELECT
            icao24,
            callsign,
            ts,
            lon,
            lat,
            baro_altitude,
            ${DELTA_SECONDS} AS dt,
            ${TURN_DEGREES} AS turn_deg
        FROM ${table}
        WHERE ts >= toDateTime({fromEpoch: UInt32})
          AND ts <  toDateTime({toEpoch: UInt32})
          AND on_ground = 0
          -- Preconditions, stated rather than hidden: see ALTITUDE_FLOOR_M and
          -- SHARP_TURN.minVelocityMps. Without them the top of this ranking is
          -- helicopters pivoting at 150 m, which is their normal behaviour.
          AND baro_altitude > ${ALTITUDE_FLOOR_M}
          AND velocity > ${SHARP_TURN.minVelocityMps}
        WINDOW w AS (PARTITION BY icao24 ORDER BY ts)
      ),
      rated AS (
        SELECT
            *,
            -- 0, not NULL: a delta with no usable interval contributes nothing
            -- and must not be able to start or extend a run.
            if(dt BETWEEN ${SHARP_TURN.minDeltaSeconds} AND ${SHARP_TURN.maxDeltaSeconds},
               turn_deg / dt, 0) AS deg_per_s
        FROM deltas
      ),
      flagged AS (
        SELECT
            *,
            deg_per_s > ${SHARP_TURN.thresholdDegPerSecond} AS hot,
            lagInFrame(deg_per_s > ${SHARP_TURN.thresholdDegPerSecond}) OVER w AS prev_hot
        FROM rated
        WINDOW w AS (PARTITION BY icao24 ORDER BY ts)
      ),
      runs AS (
        SELECT
            *,
            -- A coverage hole ends a run even between two hot samples. Without
            -- this, two hard banks 40 minutes apart merge into one Event whose
            -- started_at..ended_at span is a fiction.
            sum(dt > ${MAX_SAMPLE_GAP_SECONDS} OR hot != prev_hot) OVER
              (PARTITION BY icao24 ORDER BY ts ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW)
              AS run_id
        FROM flagged
      ),
      candidates AS (
        SELECT
            icao24,
            ${CALLSIGN} AS callsign,
            any(hot) AS is_turn,
            min(ts) AS started_at,
            max(ts) AS ended_at,
            max(deg_per_s) AS peak_deg_per_s,
            argMin(lon, ts) AS lon_rep,
            argMin(lat, ts) AS lat_rep,
            avg(baro_altitude) AS alt_avg,
            toUInt32(count()) AS points
        FROM runs
        GROUP BY icao24, run_id
      )
    SELECT
        icao24,
        callsign,
        'sharp_turn' AS kind,
        started_at,
        ended_at,
        toFloat32(peak_deg_per_s) AS magnitude,
        lon_rep AS lon,
        lat_rep AS lat,
        toNullable(toFloat32(alt_avg)) AS alt_m,
        points
    FROM candidates
    WHERE is_turn AND points >= ${SHARP_TURN.minPoints}
  `;
}

/**
 * Every detector, in the order ticket 06 publishes them. Keyed by kind so a
 * caller cannot rebuild two kinds and silently forget the third.
 */
export const DETECTOR_SQL: Record<EventKind, (source?: string) => string> = {
  orbit: orbitDetectorSql,
  vertical_rate: verticalRateDetectorSql,
  sharp_turn: sharpTurnDetectorSql,
};

/**
 * Runs one detector and returns its Events.
 *
 * This is the read path used by tests and by inspection scripts. Ticket 06
 * does NOT go through here — it wraps `DETECTOR_SQL` in an `INSERT ... SELECT`
 * so the rows never leave ClickHouse.
 */
export async function detect(
  kind: EventKind,
  { from, to, source = "states" }: DetectorParams,
): Promise<DetectedEvent[]> {
  const { fromEpoch, toEpoch } = assertInterval(from, to);
  const resultSet = await clickhouse().query({
    // The detector SQL emits DateTime, matching the `flight_events` columns it
    // is written into. Epoch seconds are a TypeScript-side concern, so the
    // conversion lives here rather than in the shared query.
    query: `
      SELECT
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
      FROM (${DETECTOR_SQL[kind](source)})
    `,
    format: "JSONEachRow",
    query_params: { fromEpoch, toEpoch },
  });
  return resultSet.json<DetectedEvent>();
}
