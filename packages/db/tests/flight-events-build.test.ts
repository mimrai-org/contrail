import { afterAll, describe, expect, test } from "bun:test";
import { clickhouse, closeClickHouse } from "../src/client";
import { INSERT_COLUMNS, rebuildFlightEvents } from "../src/flight-events-build";
import { EVENT_KINDS } from "../src/queries/flight-events";
import { currentWindow } from "../src/window";

/**
 * The rebuild's acceptance criteria are all about what happens to the TABLE —
 * that re-detecting the same interval dedups rather than doubling, and that a
 * failure publishes nothing. None of that can be asserted against a query
 * string, so these are live tests, skipped when CLICKHOUSE_URL is absent.
 *
 * They run over a narrow real interval rather than the full lookback: the
 * properties under test are about the publish mechanism, and a six-hour scan
 * would make the suite slow to prove the same thing.
 *
 * NOTE: these mutate the real `flight_events` — they append into (and, in
 * afterAll, reset) the retained history on the connected DB. Run deliberately.
 */

const live = Boolean(process.env.CLICKHOUSE_URL);

/** A fixed 30-minute slice of the seeded demo substrate (2026-07-20, which
 * persists — states carry no TTL) — enough real traffic for the detectors to
 * find something, small enough to run three times in a test. Literal, not the
 * rolling `currentWindow`, so the interval always covers data that is there. */
const INTERVAL = { from: "2026-07-20T13:00:00Z", to: "2026-07-20T13:30:00Z" };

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

/** Counts distinct Event identities, not physical rows — the deduplicated
 * logical view. `uniqExact` over the identity tuple, not FINAL: ClickHouse
 * Cloud's SharedMergeTree rejects FINAL, and this holds on any engine whether or
 * not a background merge has collapsed the re-detected duplicates yet. That is
 * exactly the guarantee under test: re-detecting an interval adds no new
 * identities. */
async function countEvents(): Promise<number> {
  const resultSet = await clickhouse().query({
    query: "SELECT uniqExact((kind, icao24, started_at)) AS n FROM flight_events",
    format: "JSONEachRow",
  });
  const [row] = await resultSet.json<{ n: string }>();
  return Number(row?.n ?? 0);
}

describe.skipIf(!live)("rebuildFlightEvents", () => {
  afterAll(async () => {
    // These tests append their 2026-07-20 test slice into the retained history;
    // reset with a replace over the current lookback so the suite does not leave
    // that slice polluting it. The live schedule re-accumulates from here.
    await rebuildFlightEvents(clickhouse(), {
      ...currentWindow(Date.now()),
      mode: "replace",
    });
    await closeClickHouse();
  }, 120_000);

  test("is idempotent: re-detecting the same interval dedups, never doubles", async () => {
    // Append mode: the same Event re-emitted must not create a new identity.
    // Measured as a delta so it holds whatever the retained history already
    // contains, and via countEvents()'s uniqExact so the guarantee is observable
    // regardless of engine or whether a background merge has run.
    const first = await rebuildFlightEvents(clickhouse(), INTERVAL);
    const afterFirst = await countEvents();
    const second = await rebuildFlightEvents(clickhouse(), INTERVAL);
    const afterSecond = await countEvents();

    // Same detection output both runs...
    expect(second.stats.map((s) => s.events)).toEqual(first.stats.map((s) => s.events));
    // ...and re-appending it adds nothing new: the identities already exist.
    expect(afterSecond).toBe(afterFirst);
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

    // Not "some rows" and not "zero rows" — the SAME rows. The append never
    // happened (fill threw before the INSERT), so the history is unchanged.
    expect(await countEvents()).toBe(before);
  }, 120_000);

  test("rejects an unbounded interval before touching anything", async () => {
    const before = await countEvents();
    await expect(
      rebuildFlightEvents(clickhouse(), { from: INTERVAL.from, to: "not-a-date" }),
    ).rejects.toThrow(RangeError);
    expect(await countEvents()).toBe(before);
  }, 60_000);
});
