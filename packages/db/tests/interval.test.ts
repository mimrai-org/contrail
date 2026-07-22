import { describe, expect, test } from "bun:test";
import {
  assertInterval,
  MAX_INTERVAL_SECONDS,
  resolveTimeWindow,
} from "../src/queries/validate";
import { currentWindow } from "../src/window";

describe("assertInterval", () => {
  test("parses an ISO pair into half-open epoch seconds", () => {
    expect(
      assertInterval("2026-07-20T13:00:00Z", "2026-07-20T18:00:00Z"),
    ).toEqual({
      fromEpoch: Date.parse("2026-07-20T13:00:00Z") / 1000,
      toEpoch: Date.parse("2026-07-20T18:00:00Z") / 1000,
    });
  });

  test("honours the offset rather than assuming UTC", () => {
    const withOffset = assertInterval(
      "2026-07-20T09:00:00-04:00",
      "2026-07-20T14:00:00-04:00",
    );
    expect(withOffset.fromEpoch).toBe(
      Date.parse("2026-07-20T13:00:00Z") / 1000,
    );
  });

  test("rejects a half-given interval, naming both sides", () => {
    expect(() => assertInterval("2026-07-20T13:00:00Z", undefined)).toThrow(
      /from and to must be given together/,
    );
    expect(() => assertInterval(undefined, "2026-07-20T18:00:00Z")).toThrow(
      /from and to must be given together/,
    );
  });

  test("rejects unparseable timestamps", () => {
    expect(() => assertInterval("yesterday", "2026-07-20T18:00:00Z")).toThrow(
      /from must be an ISO 8601 timestamp/,
    );
    expect(() => assertInterval("2026-07-20T13:00:00Z", "soon")).toThrow(
      /to must be an ISO 8601 timestamp/,
    );
  });

  test("rejects inverted and empty intervals", () => {
    expect(() =>
      assertInterval("2026-07-20T18:00:00Z", "2026-07-20T13:00:00Z"),
    ).toThrow(/strictly before/);
    expect(() =>
      assertInterval("2026-07-20T13:00:00Z", "2026-07-20T13:00:00Z"),
    ).toThrow(/strictly before/);
  });

  test("rejects an interval longer than the scan cap", () => {
    expect(() =>
      assertInterval("2026-07-19T00:00:00Z", "2026-07-21T00:00:01Z"),
    ).toThrow(/at most/);
    // Exactly at the cap is allowed.
    expect(() =>
      assertInterval("2026-07-19T00:00:00Z", "2026-07-20T00:00:00Z"),
    ).not.toThrow();
  });
});

describe("resolveTimeWindow", () => {
  const DEFAULT = 180;

  test("an explicit interval resolves to that interval, however far back", () => {
    const window = resolveTimeWindow(
      { from: "2019-03-01T00:00:00Z", to: "2019-03-01T06:00:00Z" },
      DEFAULT,
    );
    expect(window).toEqual({
      kind: "interval",
      fromEpoch: Date.parse("2019-03-01T00:00:00Z") / 1000,
      toEpoch: Date.parse("2019-03-01T06:00:00Z") / 1000,
    });
  });

  test("omitting everything falls back to the caller's default lookback", () => {
    expect(resolveTimeWindow({}, DEFAULT)).toEqual({
      kind: "since",
      sinceSeconds: DEFAULT,
    });
    // Nulls are how the component layer spells "absent"; they must not be
    // mistaken for an interval.
    expect(resolveTimeWindow({ from: null, to: null }, DEFAULT)).toEqual({
      kind: "since",
      sinceSeconds: DEFAULT,
    });
  });

  test("an explicit lookback is kept and range-checked", () => {
    expect(resolveTimeWindow({ sinceSeconds: 600 }, DEFAULT)).toEqual({
      kind: "since",
      sinceSeconds: 600,
    });
    expect(() => resolveTimeWindow({ sinceSeconds: 3601 }, DEFAULT)).toThrow(
      /sinceSeconds/,
    );
  });

  test("combining a lookback with an interval is an error, not a precedence rule", () => {
    expect(() =>
      resolveTimeWindow(
        {
          sinceSeconds: 90,
          from: "2026-07-20T13:00:00Z",
          to: "2026-07-20T18:00:00Z",
        },
        DEFAULT,
      ),
    ).toThrow(/mutually exclusive/);
    // Even a half-given interval conflicts — it still expresses the intent.
    expect(() =>
      resolveTimeWindow({ sinceSeconds: 90, from: "2026-07-20T13:00:00Z" }, DEFAULT),
    ).toThrow(/mutually exclusive/);
  });
});

describe("the rolling Window", () => {
  // Pinned instant: the invariants must hold at every "now", so the choice of
  // clock is irrelevant — fixing it just keeps the test deterministic.
  const window = currentWindow(Date.parse("2026-07-20T18:00:00Z"));

  test("is a valid interval the read layer can resolve", () => {
    expect(resolveTimeWindow(window, 180).kind).toBe("interval");
  });

  test("fits inside the scan cap, so it is queryable in one read", () => {
    const span = (Date.parse(window.to) - Date.parse(window.from)) / 1000;
    expect(span).toBeGreaterThan(0);
    expect(span).toBeLessThanOrEqual(MAX_INTERVAL_SECONDS);
  });
});
