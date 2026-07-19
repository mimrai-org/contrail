import { readdir, readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { createDbClient } from "../src/client";
import { pendingMigrations } from "../src/migrations";

const MIGRATIONS_DIR = fileURLToPath(new URL("../migrations/", import.meta.url));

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

  const available = (await readdir(MIGRATIONS_DIR)).filter((name) =>
    name.endsWith(".sql"),
  );
  const appliedResult = await client.query({
    query: "SELECT name FROM _migrations",
    format: "JSONEachRow",
  });
  const applied = (await appliedResult.json<{ name: string }>()).map(
    (row) => row.name,
  );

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
