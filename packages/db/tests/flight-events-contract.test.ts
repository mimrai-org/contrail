import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { EVENT_KINDS, MAGNITUDE_UNITS } from "../src/queries/flight-events";

/**
 * Contract test in the spirit of flights-contract: the `flight_events` DDL and
 * the TypeScript row type describe the same table in two places, and the
 * migration is where `magnitude` is documented per kind.
 *
 * That documentation is load-bearing, not decoration — a magnitude without its
 * unit is a number with no meaning, and the units differ per kind (per minute,
 * per second, m/s). This test fails when the two drift apart.
 */

const DDL = readFileSync(
  fileURLToPath(new URL("../migrations/0010-flight-events.sql", import.meta.url)),
  "utf8",
);

describe("flight_events DDL", () => {
  test("declares every column the row type promises", () => {
    for (const column of [
      "icao24",
      "callsign",
      "kind",
      "started_at",
      "ended_at",
      "magnitude",
      "lon",
      "lat",
      "alt_m",
      "points",
      "event_id",
    ]) {
      expect(DDL).toContain(column);
    }
  });

  test("documents magnitude for every kind, with its unit", () => {
    for (const kind of EVENT_KINDS) {
      expect(DDL, `migration never mentions kind '${kind}'`).toContain(kind);
    }
    // The three units are genuinely different scales; naming them in the DDL
    // is what stops a reader assuming one applies to all.
    expect(DDL).toMatch(/degrees of turn per MINUTE/i);
    expect(DDL).toMatch(/metres per SECOND/i);
    expect(DDL).toMatch(/degrees per SECOND/i);
  });

  test("states the orbit detector's altitude precondition and its reason", () => {
    // Spec honesty rule: the floor is a documented precondition, never an
    // unexplained magic number.
    expect(DDL).toContain("2500");
    expect(DDL).toMatch(/rotorcraft|flight-school/i);
  });

  test("keeps alt_m nullable, because absence is not 0 m", () => {
    expect(DDL).toMatch(/alt_m\s+Nullable\(Float32\)/);
  });

  test("orders by the ranking query's access path", () => {
    expect(DDL).toMatch(/ORDER BY \(kind, started_at, icao24\)/);
  });

  test("derives event_id as a String, so it survives JSON", () => {
    // A UInt64 id rounds past 2^53 on the way into JavaScript — measured, not
    // theoretical. Guarding the type here keeps that regression from returning.
    expect(DDL).toMatch(/event_id String MATERIALIZED/);
    expect(DDL).not.toMatch(/event_id UInt64/);
  });

  test("is idempotent, as the runner requires", () => {
    expect(DDL).toContain("CREATE TABLE IF NOT EXISTS flight_events");
  });
});

describe("MAGNITUDE_UNITS", () => {
  test("covers every kind, so no magnitude can render unitless", () => {
    expect(Object.keys(MAGNITUDE_UNITS).sort()).toEqual([...EVENT_KINDS].sort());
    for (const unit of Object.values(MAGNITUDE_UNITS)) {
      expect(unit.length).toBeGreaterThan(0);
    }
  });
});
