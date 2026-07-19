import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { FLIGHTLIST_CSV_COLUMNS } from "../src/zenodo";

/**
 * Contract test for audit DB-10: the flights DDL and the seed's CSV structure
 * describe the same 16 columns in two places (ADR-0003 keeps the SQL visible,
 * so the duplication is deliberate). This test fails when they drift.
 */

const DDL_PATH = fileURLToPath(
  new URL("../migrations/0001-flights.sql", import.meta.url),
);

function parseDdlColumns(rawSql: string): Array<{ name: string; type: string }> {
  // Comment lines may hold parentheses; drop them before locating the column block.
  const sql = rawSql
    .split("\n")
    .filter((line) => !line.trim().startsWith("--"))
    .join("\n");
  const open = sql.indexOf("(");
  const close = sql.indexOf("\n)");
  expect(open).toBeGreaterThan(-1);
  expect(close).toBeGreaterThan(open);
  return sql
    .slice(open + 1, close)
    .split("\n")
    .map((line) => line.trim().replace(/,$/, ""))
    .filter((line) => line.length > 0 && !line.startsWith("--"))
    .map((line) => {
      const match = /^(\w+) (\w+(?:\(\w+\))?)$/.exec(line);
      expect(match, `unparseable DDL column line: "${line}"`).not.toBeNull();
      return { name: match![1]!, type: match![2]! };
    });
}

describe("flights DDL ↔ seed CSV structure", () => {
  const ddlColumns = parseDdlColumns(readFileSync(DDL_PATH, "utf8"));

  test("same columns, same order", () => {
    expect(ddlColumns.map((column) => column.name)).toEqual(
      FLIGHTLIST_CSV_COLUMNS.map((column) => column.name),
    );
  });

  test("same types", () => {
    expect(ddlColumns).toEqual([...FLIGHTLIST_CSV_COLUMNS]);
  });
});
