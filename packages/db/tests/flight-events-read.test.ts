import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { EVENT_KINDS } from "../src/queries/flight-events";
import { queryFlightEvents } from "../src/queries/flight-events-read";

/**
 * Input validation only — every case here throws before ClickHouse is
 * reached, so the suite stays runnable without a database. The rows the
 * detectors produce are covered by `detectors.test.ts`.
 */
describe("queryFlightEvents validation", () => {
  const window = { from: "2026-07-20T13:00:00Z", to: "2026-07-20T18:00:00Z" };

  test("rejects a callsign passed where an address belongs", () => {
    expect(queryFlightEvents({ icao24: "N802E", ...window })).rejects.toThrow(
      RangeError,
    );
  });

  test("rejects a reversed interval", () => {
    expect(
      queryFlightEvents({
        icao24: "aae9af",
        from: window.to,
        to: window.from,
      }),
    ).rejects.toThrow(RangeError);
  });

  test("rejects a kind no detector produces", () => {
    // Naming the valid kinds in the message matters: a caller reaching for
    // 'dropout' is reaching for something we deliberately do not detect.
    expect(
      queryFlightEvents({
        icao24: "aae9af",
        ...window,
        kind: "dropout" as never,
      }),
    ).rejects.toThrow(/orbit, vertical_rate, sharp_turn/);
  });
});

/**
 * `@repo/ui` deliberately does not depend on `@repo/db` — the OpenUI boundary
 * carries payload shapes, not imports — so the component restates the event
 * kinds. Restated, not duplicated by accident: this is the test that keeps the
 * two lists in step, and it is why the restatement is allowed at all.
 */
describe("Trajectory component's mirrored event kinds", () => {
  const source = readFileSync(
    fileURLToPath(
      new URL("../../ui/src/openui/components/trajectory.tsx", import.meta.url),
    ),
    "utf8",
  );

  test("mirrors EVENT_KINDS exactly", () => {
    const block = /TRAJECTORY_EVENT_KINDS = \[([^\]]*)\]/.exec(source);
    expect(block, "TRAJECTORY_EVENT_KINDS is no longer declared as a literal array").not
      .toBeNull();
    const mirrored = [...block![1]!.matchAll(/"([a-z_]+)"/g)].map((m) => m[1]);
    expect(mirrored).toEqual([...EVENT_KINDS]);
  });

  test("renders a unit for every kind, so no magnitude appears unitless", () => {
    const block = /KIND_UNIT: Record<EventKind, string> = \{([^}]*)\}/.exec(source);
    expect(block, "KIND_UNIT is no longer declared as an object literal").not.toBeNull();
    for (const kind of EVENT_KINDS) {
      expect(block![1]!, `KIND_UNIT has no entry for '${kind}'`).toMatch(
        new RegExp(`${kind}:\\s*"[^"]+"`),
      );
    }
  });
});
