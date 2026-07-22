import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { clickhouse, closeClickHouse } from "../src/client";
import { queryAnomalyRanking } from "../src/queries/anomaly-ranking";
import { formatScanBadge, mergeScanStats, type ScanStats } from "../src/scan-stats";

/**
 * Three suites, by what they can prove without a database:
 *
 * - Input validation, which throws before ClickHouse is reached.
 * - Badge formatting, which is pure.
 * - Ranking correctness, which needs a population and so runs live, against a
 *   fixture small enough that every percentile in it can be worked out by hand.
 */

const live = Boolean(process.env.CLICKHOUSE_URL);

// A fixed anchor for the seeded fixtures below — the Window is rolling in
// production (`currentWindow`), but these events are inserted at literal
// offsets from this instant, so the reference interval must be literal too.
const WINDOW = { from: "2026-07-20T13:00:00Z", to: "2026-07-20T18:00:00Z" };

describe("queryAnomalyRanking validation", () => {
  test("rejects an interval longer than the cap", async () => {
    await expect(
      queryAnomalyRanking({ from: "2026-07-01T00:00:00Z", to: "2026-07-20T00:00:00Z" }),
    ).rejects.toThrow(RangeError);
  });

  test("rejects a reversed interval", async () => {
    await expect(
      queryAnomalyRanking({ from: WINDOW.to, to: WINDOW.from }),
    ).rejects.toThrow(RangeError);
  });

  test("rejects an unknown kind", async () => {
    await expect(
      // @ts-expect-error — the point is what happens when the type is bypassed,
      // which is exactly what an agent tool call does.
      queryAnomalyRanking({ ...WINDOW, kind: "signal_dropout" }),
    ).rejects.toThrow(/kind must be one of/);
  });

  test("rejects a limit past the context budget", async () => {
    await expect(queryAnomalyRanking({ ...WINDOW, limit: 500 })).rejects.toThrow(RangeError);
    await expect(queryAnomalyRanking({ ...WINDOW, limit: 0 })).rejects.toThrow(RangeError);
  });

  test("rejects an inverted bounding box", async () => {
    await expect(
      queryAnomalyRanking({
        ...WINDOW,
        bbox: { latMin: 40, latMax: 30, lonMin: -100, lonMax: -90 },
      }),
    ).rejects.toThrow(RangeError);
  });

  test("rejects a source that is not a bare identifier", async () => {
    // The guard on the one value interpolated rather than bound.
    await expect(
      queryAnomalyRanking({ ...WINDOW, sources: { events: "flight_events; DROP TABLE states" } }),
    ).rejects.toThrow(/bare table identifier/);
  });
});

describe("formatScanBadge", () => {
  const stats = (over: Partial<ScanStats> = {}): ScanStats => ({
    rowsRead: 6_414_741,
    bytesRead: 39_105_128,
    elapsedMs: 111,
    queryId: "test",
    ...over,
  });

  test("renders magnitude, time and engine", () => {
    expect(formatScanBadge(stats(), "positions")).toBe(
      "6.4M positions scanned · 111 ms · ClickHouse",
    );
  });

  test("omits unreported fields rather than claiming zero", () => {
    // A missing summary header must read as "we cannot say", never as a scan
    // of nothing — the badge's whole worth is that its numbers are real.
    expect(formatScanBadge(stats({ rowsRead: 0, elapsedMs: 0 }))).toBe("ClickHouse");
  });

  test("scales across magnitudes", () => {
    expect(formatScanBadge(stats({ rowsRead: 842 }), "rows")).toContain("842 rows");
    expect(formatScanBadge(stats({ rowsRead: 12_400 }), "rows")).toContain("12K rows");
    expect(formatScanBadge(stats({ rowsRead: 66_000_000 }), "flights")).toContain("66.0M flights");
  });
});

describe("mergeScanStats", () => {
  const s = (rowsRead: number, elapsedMs: number, queryId: string): ScanStats => ({
    rowsRead,
    bytesRead: rowsRead * 4,
    elapsedMs,
    queryId,
  });

  test("sums the counters and the sequential wall time", () => {
    // The COVID summary's shape: one cheap rollup read, two heavy route scans.
    const merged = mergeScanStats([s(909, 3, "a"), s(5_536_493, 330, "b"), s(5_539_220, 653, "c")]);
    expect(merged.rowsRead).toBe(11_076_622);
    expect(merged.elapsedMs).toBe(986);
    expect(formatScanBadge(merged, "flights")).toBe("11.1M flights scanned · 986 ms · ClickHouse");
  });

  test("keeps the heaviest query's id for query_log correlation", () => {
    expect(mergeScanStats([s(909, 3, "cheap"), s(5_536_493, 330, "heavy")]).queryId).toBe("heavy");
  });

  test("folds an empty list to absence, not to a scan of nothing", () => {
    expect(formatScanBadge(mergeScanStats([]))).toBe("ClickHouse");
  });
});

/**
 * A hand-built population, sized so the expected answers are arithmetic rather
 * than a second implementation of the query.
 *
 * 10 aircraft are observed. Four have Events:
 *
 *   orbit         a00001  180°/min   ← kind max
 *                 a00002   60°/min   ← kind median
 *                 a00003   30°/min
 *   vertical_rate a00004  -40 m/s    ← only aircraft of its kind
 *
 * orbit bests are [30, 60, 180], so the median is 60 and timesTypical is
 * 3.0 / 1.0 / 0.5. vertical_rate has a single aircraft, so its median is its
 * own value and its timesTypical is exactly 1.0.
 *
 * Percentiles, over all 10 observed aircraft:
 *   a00001: 7 orbit-less + 2 weaker orbits = 9/10 = 90%
 *   a00002: 7 + 1 = 8/10 = 80%
 *   a00003: 7 + 0 = 7/10 = 70%
 *   a00004: 9 vertical-rate-less + 0      = 9/10 = 90%
 */
const FIXTURE_EVENTS = "test_rank_events";
const FIXTURE_STATES = "test_rank_states";

describe.skipIf(!live)("queryAnomalyRanking correctness", () => {
  beforeAll(async () => {
    const ch = clickhouse();
    await ch.command({ query: `DROP TABLE IF EXISTS ${FIXTURE_EVENTS}` });
    await ch.command({ query: `DROP TABLE IF EXISTS ${FIXTURE_STATES}` });
    // Same shape as the real tables, including the materialised event_id.
    await ch.command({
      query: `
        CREATE TABLE ${FIXTURE_EVENTS} (
            icao24 LowCardinality(String), callsign String, kind LowCardinality(String),
            started_at DateTime, ended_at DateTime, magnitude Float32,
            lon Float64, lat Float64, alt_m Nullable(Float32), points UInt32,
            event_id String MATERIALIZED lower(hex(cityHash64(kind, icao24, toUnixTimestamp(started_at))))
        ) ENGINE = MergeTree ORDER BY (kind, started_at, icao24)`,
    });
    await ch.command({
      query: `
        CREATE TABLE ${FIXTURE_STATES} (ts DateTime, icao24 LowCardinality(String))
        ENGINE = MergeTree ORDER BY (icao24, ts)`,
    });

    const at = (minutes: number) =>
      Math.floor(Date.parse(WINDOW.from) / 1000) + minutes * 60;

    await ch.insert({
      table: FIXTURE_EVENTS,
      format: "JSONEachRow",
      values: [
        ["a00001", "ALPHA", "orbit", 180],
        ["a00002", "BRAVO", "orbit", 60],
        ["a00003", "CHARLIE", "orbit", 30],
        ["a00004", "DELTA", "vertical_rate", -40],
      ].map(([icao24, callsign, kind, magnitude], i) => ({
        icao24, callsign, kind, magnitude,
        started_at: at(10 + i), ended_at: at(11 + i),
        lon: -98, lat: 33, alt_m: 6000, points: 12,
      })),
    });

    // Ten observed aircraft: the four above plus six that did nothing unusual.
    await ch.insert({
      table: FIXTURE_STATES,
      format: "JSONEachRow",
      values: Array.from({ length: 10 }, (_, i) => ({
        ts: at(5),
        icao24: `a0000${i + 1}`,
      })),
    });
  }, 60_000);

  afterAll(async () => {
    const ch = clickhouse();
    await ch.command({ query: `DROP TABLE IF EXISTS ${FIXTURE_EVENTS}` });
    await ch.command({ query: `DROP TABLE IF EXISTS ${FIXTURE_STATES}` });
    await closeClickHouse();
  }, 60_000);

  const rank = (over = {}) =>
    queryAnomalyRanking({
      ...WINDOW,
      sources: { events: FIXTURE_EVENTS, states: FIXTURE_STATES },
      ...over,
    });

  test("a known Event lands at the percentile the population implies", async () => {
    const { events, peerAircraft } = await rank();
    expect(peerAircraft).toBe(10);

    const byIcao = Object.fromEntries(events.map((e) => [e.icao24, e]));
    expect(byIcao.a00001?.percentile).toBeCloseTo(90, 4);
    expect(byIcao.a00002?.percentile).toBeCloseTo(80, 4);
    expect(byIcao.a00003?.percentile).toBeCloseTo(70, 4);
    // A different kind, ranked against the same 10 aircraft — not against the
    // three orbiting ones.
    expect(byIcao.a00004?.percentile).toBeCloseTo(90, 4);
  });

  test("aircraft that did nothing unusual stay in the denominator", async () => {
    // The weakest orbit beats 7 of 10 aircraft. If the six uneventful ones were
    // dropped, it would beat 0 of 4 and read as unremarkable-among-the-strange.
    const { events } = await rank({ kind: "orbit" });
    expect(events.at(-1)?.percentile).toBeCloseTo(70, 4);
  });

  test("timesTypical describes magnitude against its own kind's median", async () => {
    const { events } = await rank();
    const byIcao = Object.fromEntries(events.map((e) => [e.icao24, e]));
    // orbit bests [30, 60, 180] → median 60.
    expect(byIcao.a00001?.typical).toBeCloseTo(60, 4);
    expect(byIcao.a00001?.timesTypical).toBeCloseTo(3, 4);
    expect(byIcao.a00003?.timesTypical).toBeCloseTo(0.5, 4);
    // Size, not sign: |−40| / 40.
    expect(byIcao.a00004?.timesTypical).toBeCloseTo(1, 4);
  });

  test("ranks within each kind, and does not merge the kinds", async () => {
    const { events } = await rank();
    // Grouped by kind, strongest first inside each. Deliberately NOT one
    // merged list: 180 °/min and 40 m/s have no shared order, so any
    // interleaving here would be an invented claim about which is stranger.
    const byKind = new Map<string, string[]>();
    for (const e of events) {
      byKind.set(e.kind, [...(byKind.get(e.kind) ?? []), e.icao24]);
    }
    expect(byKind.get("orbit")).toEqual(["a00001", "a00002", "a00003"]);
    expect(byKind.get("vertical_rate")).toEqual(["a00004"]);
  });

  test("limit applies per kind, so no kind can crowd out another", async () => {
    const { events } = await rank({ limit: 1 });
    // One orbit and one vertical_rate — not the two strongest overall, which
    // would have been two orbits.
    expect(events.map((e) => e.kind).sort()).toEqual(["orbit", "vertical_rate"]);
  });

  test("kind restricts the result without changing the peer population", async () => {
    const { events, peerAircraft } = await rank({ kind: "vertical_rate" });
    expect(events).toHaveLength(1);
    expect(peerAircraft).toBe(10);
    expect(events[0]?.kindAircraft).toBe(1);
  });

  test("bbox excludes Events outside it", async () => {
    const { events } = await rank({
      bbox: { latMin: 0, latMax: 10, lonMin: -120, lonMax: -110 },
    });
    expect(events).toEqual([]);
  });

  test("limit caps the rows that reach the model", async () => {
    // Two of the three orbits, with the kind pinned.
    const { events } = await rank({ kind: "orbit", limit: 2 });
    expect(events).toHaveLength(2);
  });
});

describe.skipIf(!live)("queryAnomalyRanking over the demo Window", () => {
  afterAll(closeClickHouse);

  test("reports the server's own scan statistics, and returns under 500 ms", async () => {
    const started = Date.now();
    const { events, peerAircraft, scan, scanBadge } = await queryAnomalyRanking(WINDOW);
    const wallMs = Date.now() - started;

    expect(events.length).toBeGreaterThan(0);
    expect(peerAircraft).toBeGreaterThan(1000);

    // Not a wall-clock measurement and not a table-size estimate: the scan
    // genuinely touched millions of rows, and ClickHouse said so.
    expect(scan.rowsRead).toBeGreaterThan(1_000_000);
    expect(scan.elapsedMs).toBeGreaterThan(0);
    expect(scan.elapsedMs).toBeLessThanOrEqual(wallMs);
    expect(scan.queryId).toMatch(/^[0-9a-f-]{36}$/);
    expect(scanBadge).toMatch(/^\d+(\.\d+)?[KMB]? positions scanned · \d+ ms · ClickHouse$/);

    expect(wallMs).toBeLessThan(500);
  }, 30_000);

  test("percentiles are shares of the observed population, never above 100", async () => {
    const { events, peerAircraft } = await queryAnomalyRanking(WINDOW);
    for (const event of events) {
      expect(event.percentile).toBeGreaterThan(0);
      expect(event.percentile).toBeLessThanOrEqual(100);
      expect(event.kindAircraft).toBeLessThanOrEqual(peerAircraft);
      expect(event.timesTypical).toBeGreaterThan(0);
    }
    // Descending by |magnitude| inside each kind — and only inside.
    const byKind = new Map<string, number[]>();
    for (const e of events) {
      byKind.set(e.kind, [...(byKind.get(e.kind) ?? []), Math.abs(e.magnitude)]);
    }
    for (const magnitudes of byKind.values()) {
      expect([...magnitudes].sort((a, b) => b - a)).toEqual(magnitudes);
    }
    // All three detectors represented over the demo Window.
    expect([...byKind.keys()].sort()).toEqual(["orbit", "sharp_turn", "vertical_rate"]);
  }, 30_000);
});
