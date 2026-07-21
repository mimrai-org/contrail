import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { clickhouse, closeClickHouse } from "../src/client";
import {
  ALTITUDE_FLOOR_M,
  DETECTOR_SQL,
  MAX_SAMPLE_GAP_SECONDS,
  ORBIT,
  SHARP_TURN,
  VERTICAL_RATE,
  detect,
  orbitDetectorSql,
  sharpTurnDetectorSql,
  verticalRateDetectorSql,
  type DetectedEvent,
} from "../src/queries/detectors";
import { EVENT_KINDS } from "../src/queries/flight-events";

/**
 * Two kinds of test here, and the split is deliberate.
 *
 * The SQL-text tests are offline and always run: they guard the invariants
 * that a reader could quietly delete while debugging — above all the `dt`
 * guard, whose absence produces plausible-looking numbers rather than an
 * error.
 *
 * The fixture tests need ClickHouse, because the thing under test IS the SQL.
 * Asserting on a query string proves nothing about what ClickHouse does with
 * `%` on a negative dividend; only running it does. They are skipped rather
 * than failed when CLICKHOUSE_URL is absent, so `bun test` stays green offline
 * — but they are the tests that actually earn the acceptance criteria.
 */

describe("detector SQL", () => {
  const all = [orbitDetectorSql(), verticalRateDetectorSql(), sharpTurnDetectorSql()];

  test("every kind has a detector", () => {
    expect(Object.keys(DETECTOR_SQL).sort()).toEqual([...EVENT_KINDS].sort());
  });

  test("emits the flight_events column shape, in order", () => {
    // Ticket 06 does `INSERT INTO <staging> SELECT ...` against these. A
    // renamed or reordered column there is a silently mis-populated table.
    for (const sql of all) {
      const projected = sql.slice(sql.lastIndexOf("SELECT"));
      const columns = ["icao24", "callsign", "kind", "started_at", "ended_at",
        "magnitude", "lon", "lat", "alt_m", "points"];
      let cursor = -1;
      for (const column of columns) {
        const at = projected.indexOf(`${column},`) >= 0
          ? projected.indexOf(`${column},`)
          : projected.indexOf(column);
        expect(at, `${column} missing from the projection`).toBeGreaterThan(cursor);
        cursor = at;
      }
    }
  });

  test("guards every delta against the epoch-0 lagInFrame default", () => {
    // The failure this prevents is not an error, it is a wrong answer: the
    // first row of each partition yields dt ≈ 1.78e9 s, which dominates any
    // sum or max downstream. Cost one withdrawn ticket already (ticket 01).
    for (const sql of all) {
      expect(sql).toContain(`dt > ${MAX_SAMPLE_GAP_SECONDS}`);
    }
    expect(orbitDetectorSql()).toContain(`dt BETWEEN 1 AND ${MAX_SAMPLE_GAP_SECONDS}`);
    expect(sharpTurnDetectorSql()).toContain(
      `dt BETWEEN ${SHARP_TURN.minDeltaSeconds} AND ${SHARP_TURN.maxDeltaSeconds}`,
    );
  });

  test("wraps heading deltas at 360°, with the +540 that makes % behave", () => {
    for (const sql of [orbitDetectorSql(), sharpTurnDetectorSql()]) {
      expect(sql).toContain("+ 540) % 360 - 180");
    }
  });

  test("states the altitude precondition where it applies, and nowhere else", () => {
    expect(orbitDetectorSql()).toContain(`> ${ALTITUDE_FLOOR_M}`);
    expect(sharpTurnDetectorSql()).toContain(`> ${ALTITUDE_FLOOR_M}`);
    // Vertical rate is deliberately NOT floored: an abnormal descent through
    // 2,000 m is exactly the case worth surfacing, and the rate itself already
    // excludes the rotorcraft population.
    expect(verticalRateDetectorSql()).not.toContain(`> ${ALTITUDE_FLOOR_M}`);
  });

  test("only accepts a bare identifier as the source table", () => {
    expect(() => orbitDetectorSql("states_fixture_1")).not.toThrow();
    expect(() => orbitDetectorSql("states; DROP TABLE states")).toThrow(RangeError);
    expect(() => orbitDetectorSql("a.b")).toThrow(RangeError);
    expect(() => orbitDetectorSql("")).toThrow(RangeError);
  });
});

/**
 * Fixture trajectories, hand-built so that every acceptance criterion has a
 * row that proves it. Each aircraft exists to be either found or rejected, and
 * the ICAO24s are named for what they test.
 */
const FIXTURE_TABLE = "states_detector_fixture";
const T0 = Date.UTC(2026, 6, 20, 13, 0, 0) / 1000;
const FROM = "2026-07-20T13:00:00Z";
// The full demo Window, not a convenient hour: the duration band can only
// reject a five-hour orbiter if the query interval is wide enough to SEE five
// hours of it. See the note on ORBIT.maxDurationSeconds.
const TO = "2026-07-20T18:00:00Z";

interface FixtureRow {
  ts: number;
  icao24: string;
  callsign: string;
  lon: number;
  lat: number;
  baro_altitude: number | null;
  velocity: number;
  heading: number;
  vertical_rate: number;
  on_ground: 0 | 1;
}

function track(
  icao24: string,
  callsign: string,
  count: number,
  stepSeconds: number,
  at: (i: number) => Partial<FixtureRow>,
): FixtureRow[] {
  return Array.from({ length: count }, (_, i) => ({
    ts: T0 + i * stepSeconds,
    icao24,
    callsign,
    lon: -100,
    lat: 35,
    baro_altitude: 5000,
    velocity: 200,
    heading: 0,
    vertical_rate: 0,
    on_ground: 0 as const,
    ...at(i),
  }));
}

const FIXTURES: FixtureRow[] = [
  // ORBIT, found. 40 samples at 25 s (the observed p50 cadence), turning 30°
  // each — 1,170° over 975 s = 72.0 °/min. Headings run 0…1170 mod 360, so the
  // track crosses north three times: if the wraparound were wrong this would
  // still be found, but with a wildly wrong magnitude.
  ...track("a10000", "ORBITER", 40, 25, (i) => ({ heading: (i * 30) % 360 })),

  // ORBIT, rejected by the altitude floor. Identical geometry at 300 m — the
  // flight-school circuit the naive detector kept surfacing.
  ...track("a10001", "LOWORBIT", 40, 25, (i) => ({
    heading: (i * 30) % 360,
    baro_altitude: 300,
  })),

  // ORBIT, rejected by the duration band. Same circling, five hours of it:
  // this is the banner tow / survey aircraft doing its job.
  ...track("a10002", "ALLDAY", 720, 25, (i) => ({ heading: (i * 30) % 360 })),

  // WRAPAROUND, isolated. Oscillates 350° → 10° → 350°: every delta is a 20°
  // turn the short way round. 39 × 20 = 780° over 975 s = 48.0 °/min. Read the
  // long way round each delta is 340°, giving 13,260° and a magnitude of 816 —
  // so this test tells the two apart by a factor of 17.
  ...track("a10003", "NORTHX", 40, 25, (i) => ({ heading: i % 2 === 0 ? 350 : 10 })),

  // VERTICAL RATE, found. -30 m/s reported, and the altitude really falls
  // 900 m per 30 s sample, so the barometric cross-check agrees.
  ...track("a20000", "DIVER", 6, 30, (i) => ({
    vertical_rate: -30,
    baro_altitude: 12000 - i * 900,
  })),

  // VERTICAL RATE, rejected by the cross-check. The transponder claims -30 m/s
  // while the aircraft sits at 12,000 m. That is a sensor fault, and
  // publishing it would be publishing a lie about an aircraft.
  ...track("a20001", "STUCKVR", 6, 30, () => ({
    vertical_rate: -30,
    baro_altitude: 12000,
  })),

  // SHARP TURN, found. 80° per 10 s = 8 °/s, above the 6 °/s threshold, at
  // altitude and at 200 m/s.
  ...track("a30000", "BANKER", 4, 10, (i) => ({ heading: (i * 80) % 360 })),

  // SHARP TURN, rejected by the airspeed precondition. The same heading rate
  // at 20 m/s is a helicopter pivoting, which is what helicopters do.
  ...track("a30001", "HELO", 4, 10, (i) => ({
    heading: (i * 80) % 360,
    velocity: 20,
  })),
];

const live = Boolean(process.env.CLICKHOUSE_URL);

describe.skipIf(!live)("detectors against fixture trajectories", () => {
  const found: Record<string, DetectedEvent[]> = {};

  beforeAll(async () => {
    const client = clickhouse();
    await client.command({
      query: `DROP TABLE IF EXISTS ${FIXTURE_TABLE}`,
      clickhouse_settings: { wait_end_of_query: 1 },
    });
    // `AS states` rather than a copied DDL: a fixture whose column types have
    // drifted from the real table tests the wrong query.
    await client.command({
      query: `CREATE TABLE ${FIXTURE_TABLE} AS states`,
      clickhouse_settings: { wait_end_of_query: 1 },
    });
    await client.insert({
      table: FIXTURE_TABLE,
      values: FIXTURES.map((row) => ({ ...row, origin_country: "Testland", geo_altitude: null })),
      format: "JSONEachRow",
      clickhouse_settings: { wait_end_of_query: 1 },
    });
    for (const kind of EVENT_KINDS) {
      found[kind] = await detect(kind, { from: FROM, to: TO, source: FIXTURE_TABLE });
    }
    // Four network round trips against ClickHouse Cloud; the default 5 s is a
    // unit-test budget, not a round-trip one.
  }, 60_000);

  afterAll(async () => {
    await clickhouse().command({ query: `DROP TABLE IF EXISTS ${FIXTURE_TABLE}` });
    await closeClickHouse();
  });

  const byAircraft = (kind: string, icao24: string) =>
    found[kind]!.filter((event) => event.icao24 === icao24);

  describe("orbit", () => {
    test("finds a circling aircraft and reports turn per minute", () => {
      const [event, ...rest] = byAircraft("orbit", "a10000");
      expect(rest).toHaveLength(0);
      expect(event).toBeDefined();
      // 39 deltas × 30° over 975 s.
      expect(event!.magnitude).toBeCloseTo(72, 1);
      expect(event!.points).toBe(40);
      expect(event!.callsign).toBe("ORBITER");
      expect(event!.started_at).toBe(T0);
      expect(event!.ended_at).toBe(T0 + 39 * 25);
      expect(event!.alt_m).toBeCloseTo(5000, 0);
    });

    test("crosses north without inflating the turn — the 360° wraparound", () => {
      // The load-bearing test for `(delta + 540) % 360 - 180`. Each 350°→10°
      // step is a 20° turn; read the long way it is 340°, which would make
      // this magnitude 816 instead of 48.
      const [event] = byAircraft("orbit", "a10003");
      expect(event).toBeDefined();
      expect(event!.magnitude).toBeCloseTo(48, 1);
      expect(event!.magnitude).toBeLessThan(ORBIT.minTotalTurnDegrees);
    });

    test("rejects the low-altitude orbiter — the stated precondition", () => {
      expect(byAircraft("orbit", "a10001")).toHaveLength(0);
    });

    test("rejects the five-hour orbiter — the duration band", () => {
      // This is the aircraft the naive cumulative-degrees detector ranked
      // first. Per-minute normalisation plus the band is what excludes it.
      expect(byAircraft("orbit", "a10002")).toHaveLength(0);
    });
  });

  describe("vertical rate", () => {
    test("finds a sustained descent and signs the magnitude", () => {
      const [event, ...rest] = byAircraft("vertical_rate", "a20000");
      expect(rest).toHaveLength(0);
      expect(event).toBeDefined();
      expect(event!.magnitude).toBeCloseTo(-30, 1);
      expect(event!.magnitude).toBeLessThan(-VERTICAL_RATE.thresholdMps);
      expect(event!.points).toBe(6);
      // The representative point is where the manoeuvre began, so alt_m is the
      // altitude it started from, not the average of the descent.
      expect(event!.alt_m).toBeCloseTo(12000, 0);
    });

    test("rejects a reported rate the barometer does not confirm", () => {
      expect(byAircraft("vertical_rate", "a20001")).toHaveLength(0);
    });
  });

  describe("sharp turn", () => {
    test("finds a hard bank and reports degrees per second", () => {
      const [event, ...rest] = byAircraft("sharp_turn", "a30000");
      expect(rest).toHaveLength(0);
      expect(event).toBeDefined();
      expect(event!.magnitude).toBeCloseTo(8, 1);
      expect(event!.magnitude).toBeGreaterThan(SHARP_TURN.thresholdDegPerSecond);
    });

    test("rejects the same heading rate at helicopter airspeed", () => {
      expect(byAircraft("sharp_turn", "a30001")).toHaveLength(0);
    });
  });

  test("a fixture aircraft only produces the kind it was built for", () => {
    // Cross-contamination would make the counts above accidental rather than
    // meaningful: an orbit that also fires sharp_turn is a detector that
    // cannot tell circling from banking.
    expect(byAircraft("sharp_turn", "a10000")).toHaveLength(0);
    expect(byAircraft("orbit", "a30000")).toHaveLength(0);
    expect(byAircraft("vertical_rate", "a10000")).toHaveLength(0);
  });
});
