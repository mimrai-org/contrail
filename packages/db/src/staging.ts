import type { ClickHouseClient } from "@clickhouse/client";

/**
 * Atomic-publish pattern (STD-03): fill a `<table>_staging` copy, then swap
 * it into place with EXCHANGE TABLES. The target table is never truncated
 * and never observable half-loaded; if `fill` throws, the target is
 * untouched and the partial staging is left behind for inspection.
 *
 * Table names are internal constants, never user input — they are
 * interpolated into DDL because EXCHANGE/CREATE take no query params.
 */
export async function publishViaStaging(
  client: ClickHouseClient,
  table: string,
  fill: (staging: string) => Promise<void>,
  options: { dropStagingAfter?: boolean } = {},
): Promise<{ staging: string }> {
  const staging = `${table}_staging`;
  await command(client, `DROP TABLE IF EXISTS ${staging}`);
  await command(client, `CREATE TABLE ${staging} AS ${table}`);
  await fill(staging);
  await command(client, `EXCHANGE TABLES ${table} AND ${staging}`);
  // After the swap, staging holds the PREVIOUS dataset (rollback copy).
  if (options.dropStagingAfter) {
    await command(client, `DROP TABLE ${staging}`);
  }
  return { staging };
}

function command(client: ClickHouseClient, query: string): Promise<unknown> {
  return client.command({
    query,
    clickhouse_settings: { wait_end_of_query: 1 },
  });
}
