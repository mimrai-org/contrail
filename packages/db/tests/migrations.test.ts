import { describe, expect, test } from "bun:test";
import {
  migrationNumber,
  pendingMigrations,
  sortMigrations,
} from "../src/migrations";

describe("migrationNumber", () => {
  test("extrae el prefijo numérico", () => {
    expect(migrationNumber("0001-flights.sql")).toBe(1);
    expect(migrationNumber("0042-some-table.sql")).toBe(42);
  });

  test("rechaza nombres fuera del patrón", () => {
    expect(() => migrationNumber("flights.sql")).toThrow("Invalid migration name");
    expect(() => migrationNumber("001-short.sql")).toThrow("Invalid migration name");
    expect(() => migrationNumber("0001-Bad_Name.sql")).toThrow("Invalid migration name");
    expect(() => migrationNumber("0001-flights.txt")).toThrow("Invalid migration name");
  });
});

describe("sortMigrations", () => {
  test("ordena por número, no lexicográficamente", () => {
    expect(
      sortMigrations(["0010-later.sql", "0002-states.sql", "0001-flights.sql"]),
    ).toEqual(["0001-flights.sql", "0002-states.sql", "0010-later.sql"]);
  });

  test("rechaza números duplicados", () => {
    expect(() => sortMigrations(["0001-a.sql", "0001-b.sql"])).toThrow(
      "Duplicate migration number 1",
    );
  });
});

describe("pendingMigrations", () => {
  const available = ["0001-flights.sql", "0002-states.sql", "0003-mv.sql"];

  test("devuelve las no aplicadas, en orden", () => {
    expect(pendingMigrations(available, ["0001-flights.sql"])).toEqual([
      "0002-states.sql",
      "0003-mv.sql",
    ]);
  });

  test("devuelve vacío cuando todo está aplicado", () => {
    expect(pendingMigrations(available, [...available])).toEqual([]);
  });

  test("falla si el historial aplicado tiene una migración que ya no existe", () => {
    expect(() => pendingMigrations(available, ["0009-ghost.sql"])).toThrow(
      "drifted history",
    );
  });
});
