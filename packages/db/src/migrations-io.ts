import { readdir } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import type { ClickHouseClient } from "@clickhouse/client";

/**
 * I/O shared by the migration runner and the smoke script — kept out of
 * migrations.ts (pure logic) and out of the public API (operational detail).
 */

export const MIGRATIONS_DIR = fileURLToPath(
  new URL("../migrations/", import.meta.url),
);

export async function listMigrationFiles(): Promise<string[]> {
  return (await readdir(MIGRATIONS_DIR)).filter((name) => name.endsWith(".sql"));
}

export async function appliedMigrations(
  client: ClickHouseClient,
): Promise<string[]> {
  const result = await client.query({
    query: "SELECT name FROM _migrations",
    format: "JSONEachRow",
  });
  return (await result.json<{ name: string }>()).map((row) => row.name);
}
