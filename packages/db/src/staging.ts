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

/**
 * Accumulate-publish: fill a `<table>_staging` copy, then APPEND it into the
 * target with `INSERT ... SELECT` instead of swapping it in. The counterpart to
 * {@link publishViaStaging}, for a target that grows over time rather than being
 * replaced whole — here, `flight_events` under ReplacingMergeTree, where each
 * detection run adds its window and the engine collapses the overlap.
 *
 * Same all-or-nothing guarantee on the *build*: `fill` runs to completion in
 * staging before a single row reaches the target, so a detector that throws
 * mid-build leaves the target untouched. The append itself is idempotent by
 * construction — the target's dedup key means re-inserting an Event already
 * present is a no-op after merge, so a retried run cannot double-count.
 *
 * `columns` is explicit because the target has a MATERIALIZED `event_id` that
 * `SELECT *` would try (and fail) to write; naming the stored columns both sides
 * lets the target re-derive it. Internal constants, interpolated like the table
 * names — never user input.
 */
export async function accumulateViaStaging(
  client: ClickHouseClient,
  table: string,
  columns: readonly string[],
  fill: (staging: string) => Promise<void>,
): Promise<void> {
  const staging = `${table}_staging`;
  const cols = columns.join(", ");
  await command(client, `DROP TABLE IF EXISTS ${staging}`);
  await command(client, `CREATE TABLE ${staging} AS ${table}`);
  await fill(staging);
  await command(
    client,
    `INSERT INTO ${table} (${cols}) SELECT ${cols} FROM ${staging}`,
  );
  // Staging is a transient build buffer here, not a rollback copy — its rows are
  // now in the target, so drop it.
  await command(client, `DROP TABLE ${staging}`);
}

function command(client: ClickHouseClient, query: string): Promise<unknown> {
  return client.command({
    query,
    clickhouse_settings: { wait_end_of_query: 1 },
  });
}
