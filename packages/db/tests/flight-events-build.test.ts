import { afterAll, describe, expect, test } from "bun:test";
import { clickhouse, closeClickHouse } from "../src/client";
import { INSERT_COLUMNS, rebuildFlightEvents } from "../src/flight-events-build";
import { EVENT_KINDS } from "../src/queries/flight-events";
import { DEMO_WINDOW } from "../src/window";

/**
 * The rebuild's acceptance criteria are all about what happens to the TABLE —
 * that re-running replaces rather than appends, and that a failure publishes
 * nothing. None of that can be asserted against a query string, so these are
 * live tests, skipped when CLICKHOUSE_URL is absent.
 *
 * They run over a narrow real interval rather than the full Window: the
 * properties under test are about the publish mechanism, and a five-hour scan
 * would make the suite slow to prove the same thing.
 */

const live = Boolean(process.env.CLICKHOUSE_URL);

/** 30 minutes inside the Window — enough real traffic for the detectors to
 * find something, small enough to run three times in a test. */
const INTERVAL = { from: DEMO_WINDOW.from, to: "2026-07-20T13:30:00Z" };

describe("INSERT_COLUMNS", () => {
  test("never names event_id, which the table materialises", () => {
    // Naming it would make every INSERT fail — but only at runtime, inside a
    // task, after a detector had already run.
    expect(INSERT_COLUMNS).not.toContain("event_id");
  });

  test("covers every column a detector emits", () => {
    expect([...INSERT_COLUMNS]).toEqual([
      "icao24", "callsign", "kind", "started_at", "ended_at",
      "magnitude", "lon", "lat", "alt_m", "points",
    ]);
  });
});

async function countEvents(): Promise<number> {
  const resultSet = await clickhouse().query({
    query: "SELECT count() AS n FROM flight_events",
    format: "JSONEachRow",
  });
  const [row] = await resultSet.json<{ n: string }>();
  return Number(row?.n ?? 0);
}

describe.skipIf(!live)("rebuildFlightEvents", () => {
  afterAll(async () => {
    // Leave the table holding the demo Window, not the 30-minute test slice —
    // the next thing to read it is the demo.
    await rebuildFlightEvents(clickhouse(), DEMO_WINDOW);
    await closeClickHouse();
  }, 120_000);

  test("is idempotent: re-running replaces the table, never appends", async () => {
    const first = await rebuildFlightEvents(clickhouse(), INTERVAL);
    const afterFirst = await countEvents();
    const second = await rebuildFlightEvents(clickhouse(), INTERVAL);
    const afterSecond = await countEvents();

    expect(afterFirst).toBe(first.total);
    expect(afterSecond).toBe(second.total);
    // The assertion that matters: identical, not doubled.
    expect(afterSecond).toBe(afterFirst);
    expect(second.stats.map((s) => s.events)).toEqual(first.stats.map((s) => s.events));
  }, 120_000);

  test("reports every kind, with counts and elapsed time", async () => {
    const result = await rebuildFlightEvents(clickhouse(), INTERVAL);
    expect(result.stats.map((s) => s.kind)).toEqual([...EVENT_KINDS]);
    for (const stat of result.stats) {
      expect(stat.elapsedMs).toBeGreaterThan(0);
      expect(stat.events).toBeGreaterThanOrEqual(0);
    }
    expect(result.total).toBe(result.stats.reduce((n, s) => n + s.events, 0));
  }, 120_000);

  test("a failing detector leaves flight_events untouched", async () => {
    // The criterion is "fails loudly rather than writing a partial table".
    // Pointing the detectors at a table that does not exist makes the first
    // INSERT throw mid-fill, which is exactly the shape of a detector whose
    // SQL was broken by a bad threshold edit.
    const before = await countEvents();
    expect(before).toBeGreaterThan(0);

    await expect(
      rebuildFlightEvents(clickhouse(), { ...INTERVAL, source: "no_such_states_table" }),
    ).rejects.toThrow();

    // Not "some rows" and not "zero rows" — the SAME rows. The EXCHANGE never
    // happened, so the previous Events are still published.
    expect(await countEvents()).toBe(before);
  }, 120_000);

  test("rejects an unbounded interval before touching anything", async () => {
    const before = await countEvents();
    await expect(
      rebuildFlightEvents(clickhouse(), { from: DEMO_WINDOW.from, to: "not-a-date" }),
    ).rejects.toThrow(RangeError);
    expect(await countEvents()).toBe(before);
  }, 60_000);
});
