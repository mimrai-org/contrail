import type { ResultSet } from "@clickhouse/client";

/**
 * What a query actually touched, as reported by the server that ran it.
 *
 * The scan badge (spec §4) is a claim made to a sceptical audience: "3.1M
 * positions scanned · 184 ms · ClickHouse". The only way that claim survives
 * "is that real?" is if the numbers are the server's own, so nothing here is
 * estimated, derived from table sizes, or measured with a wall clock — every
 * field is read back out of ClickHouse's response.
 */
export interface ScanStats {
  /** Rows ClickHouse read to answer the query, not rows returned. */
  rowsRead: number;
  /** Bytes read, same basis as `rowsRead`. */
  bytesRead: number;
  /** Server-side execution time. Excludes network and JSON parsing. */
  elapsedMs: number;
  /** For correlating a badge with `system.query_log` when someone asks. */
  queryId: string;
}

/**
 * ClickHouse's per-query summary, sent as the `x-clickhouse-summary` response
 * header. Every value arrives as a decimal string because these are 64-bit
 * counters — `read_rows` on the `flights` table would round past 2^53 as a
 * JSON number.
 */
interface ClickHouseSummary {
  read_rows?: string;
  read_bytes?: string;
  elapsed_ns?: string;
}

/**
 * Reads the scan statistics off a completed query.
 *
 * Deliberately total rather than throwing: the header is documented but
 * optional, and a missing summary must degrade to "we cannot say" rather than
 * fail a query that otherwise returned correct rows. Callers render zeros as
 * absence — see `formatScanBadge`, which omits an unreported field instead of
 * printing "0 positions scanned".
 *
 * Call this **before** consuming the result set: `response_headers` is
 * populated when the response head arrives, but `json()` is what most callers
 * reach for first and it is easy to let the ResultSet go out of scope.
 */
export function readScanStats(resultSet: ResultSet<"JSONEachRow">): ScanStats {
  const raw = resultSet.response_headers?.["x-clickhouse-summary"];
  const summary = parseSummary(raw);

  return {
    rowsRead: toCount(summary.read_rows),
    bytesRead: toCount(summary.read_bytes),
    // Nanoseconds to milliseconds. Rounded because sub-millisecond precision is
    // noise next to network variance, and the badge renders whole milliseconds.
    elapsedMs: Math.round(toCount(summary.elapsed_ns) / 1e6),
    queryId: resultSet.query_id,
  };
}

function parseSummary(raw: string | string[] | undefined): ClickHouseSummary {
  // Node's header bag types repeated headers as an array; ClickHouse sends one.
  const value = Array.isArray(raw) ? raw[0] : raw;
  if (typeof value !== "string") return {};
  try {
    return JSON.parse(value) as ClickHouseSummary;
  } catch {
    return {};
  }
}

function toCount(value: string | undefined): number {
  if (value === undefined) return 0;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

/**
 * Folds the statistics of several queries into one badge-able total.
 *
 * Some answers are assembled from more than one query — the COVID summary runs
 * five. Badging only the last of them would understate the work by orders of
 * magnitude, and badging each separately would hand the model five strings to
 * choose wrongly between, so the fold happens here rather than at the call
 * site.
 *
 * Rows and bytes sum because they are disjoint counters over the same request,
 * however the queries were scheduled: the total work really is the sum.
 *
 * `elapsedMs` depends on scheduling. Sequential queries (the default) sum,
 * because the wall the user waits on really is the sum. Concurrent queries
 * (`{ concurrent: true }`) take the max instead: they overlap on the wall
 * clock, so summing would claim the answer took longer than it did — the same
 * dishonesty, mirrored. The caller knows how it ran, so it says which.
 *
 * `queryId` keeps the heaviest query's id — that is the one worth pulling from
 * `system.query_log` when someone asks the badge to prove itself.
 */
export function mergeScanStats(
  all: ScanStats[],
  { concurrent = false }: { concurrent?: boolean } = {},
): ScanStats {
  const empty: ScanStats = { rowsRead: 0, bytesRead: 0, elapsedMs: 0, queryId: "" };
  return all.reduce(
    (acc, s) => ({
      rowsRead: acc.rowsRead + s.rowsRead,
      bytesRead: acc.bytesRead + s.bytesRead,
      elapsedMs: concurrent
        ? Math.max(acc.elapsedMs, s.elapsedMs)
        : acc.elapsedMs + s.elapsedMs,
      queryId: s.rowsRead > acc.rowsRead ? s.queryId : acc.queryId,
    }),
    empty,
  );
}

/**
 * The badge string, e.g. `3.1M positions scanned · 184 ms · ClickHouse`.
 *
 * Lives here rather than in the UI so that the number and the sentence
 * describing it are produced in one place — the agent hands the finished
 * string to `ScanBadge`, and cannot restate it wrongly on the way.
 *
 * `unit` names what a row *is* for the query that ran. Rows in `states` are
 * position reports, so the demo's ranking query says "positions"; a ranking
 * over `flights` would say "flights". Calling everything "rows" would be
 * accurate and meaningless.
 */
export function formatScanBadge(stats: ScanStats, unit = "rows"): string {
  const parts: string[] = [];
  if (stats.rowsRead > 0) {
    parts.push(`${formatCount(stats.rowsRead)} ${unit} scanned`);
  }
  if (stats.elapsedMs > 0) parts.push(`${stats.elapsedMs} ms`);
  parts.push("ClickHouse");
  return parts.join(" · ");
}

/** 6_414_741 → "6.4M". Two significant-ish digits: the badge is a magnitude. */
function formatCount(n: number): string {
  if (n >= 1e9) return `${(n / 1e9).toFixed(1)}B`;
  if (n >= 1e6) return `${(n / 1e6).toFixed(1)}M`;
  if (n >= 1e3) return `${(n / 1e3).toFixed(0)}K`;
  return String(n);
}
