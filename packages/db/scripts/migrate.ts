import { readFile } from "node:fs/promises";
import { createDbClient } from "../src/client";
import { pendingMigrations } from "../src/migrations";
import {
  MIGRATIONS_DIR,
  appliedMigrations,
  listMigrationFiles,
} from "../src/migrations-io";

const client = createDbClient();

try {
  await client.command({
    query: `
      CREATE TABLE IF NOT EXISTS _migrations (
          name String,
          applied_at DateTime DEFAULT now()
      )
      ENGINE = MergeTree
      ORDER BY name
    `,
    clickhouse_settings: { wait_end_of_query: 1 },
  });

  const available = await listMigrationFiles();
  const applied = await appliedMigrations(client);

  const pending = pendingMigrations(available, applied);
  if (pending.length === 0) {
    console.log(`Nothing to do — ${applied.length} migration(s) already applied.`);
  }

  for (const name of pending) {
    const sql = await readFile(`${MIGRATIONS_DIR}${name}`, "utf8");
    console.log(`Applying ${name}…`);
    await client.command({
      query: sql,
      clickhouse_settings: { wait_end_of_query: 1 },
    });
    await client.insert({
      table: "_migrations",
      values: [{ name }],
      format: "JSONEachRow",
    });
    console.log(`  ✔ ${name}`);
  }
} finally {
  await client.close();
}
