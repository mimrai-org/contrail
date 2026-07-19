import { describe, expect, test } from "bun:test";
import {
  migrationNumber,
  pendingMigrations,
  sortMigrations,
} from "../src/migrations";

describe("migrationNumber", () => {
  test("extracts the numeric prefix", () => {
    expect(migrationNumber("0001-flights.sql")).toBe(1);
    expect(migrationNumber("0042-some-table.sql")).toBe(42);
  });

  test("rejects names outside the pattern", () => {
    expect(() => migrationNumber("flights.sql")).toThrow("Invalid migration name");
    expect(() => migrationNumber("001-short.sql")).toThrow("Invalid migration name");
    expect(() => migrationNumber("0001-Bad_Name.sql")).toThrow("Invalid migration name");
    expect(() => migrationNumber("0001-flights.txt")).toThrow("Invalid migration name");
  });
});

describe("sortMigrations", () => {
  test("sorts numerically, not lexicographically", () => {
    expect(
      sortMigrations(["0010-later.sql", "0002-states.sql", "0001-flights.sql"]),
    ).toEqual(["0001-flights.sql", "0002-states.sql", "0010-later.sql"]);
  });

  test("rejects duplicate numbers", () => {
    expect(() => sortMigrations(["0001-a.sql", "0001-b.sql"])).toThrow(
      "Duplicate migration number 1",
    );
  });
});

describe("pendingMigrations", () => {
  const available = ["0001-flights.sql", "0002-states.sql", "0003-mv.sql"];

  test("returns the unapplied ones, in order", () => {
    expect(pendingMigrations(available, ["0001-flights.sql"])).toEqual([
      "0002-states.sql",
      "0003-mv.sql",
    ]);
  });

  test("returns empty when everything is applied", () => {
    expect(pendingMigrations(available, [...available])).toEqual([]);
  });

  test("fails when the applied history holds a migration that no longer exists", () => {
    expect(() => pendingMigrations(available, ["0009-ghost.sql"])).toThrow(
      "drifted history",
    );
  });

  test("fails when the applied history is not a contiguous prefix (DB-06)", () => {
    expect(() => pendingMigrations(available, ["0002-states.sql"])).toThrow(
      "not contiguous",
    );
    expect(() =>
      pendingMigrations(available, ["0001-flights.sql", "0003-mv.sql"]),
    ).toThrow("not contiguous");
  });

  test("fails when a migration is recorded twice in the history (DB-06)", () => {
    expect(() =>
      pendingMigrations(available, ["0001-flights.sql", "0001-flights.sql"]),
    ).toThrow("more than once");
  });
});
