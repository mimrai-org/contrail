import type { ClickHouseClient } from "@clickhouse/client";
import { DETECTOR_SQL } from "./queries/detectors";
import { EVENT_KINDS, type EventKind } from "./queries/flight-events";
import { assertInterval } from "./queries/validate";
import { accumulateViaStaging, publishViaStaging } from "./staging";

/**
 * Rebuilds `flight_events` by running the three detectors (ticket 05) over an
 * interval — the precompute half of spec §4's split, where detection is
 * precomputed and ranking stays live.
 *
 * The durable wrapper is the Trigger.dev task (`detect-flight-events`); this
 * function is the part worth testing and re-running, and it deliberately takes
 * a client rather than reaching for the singleton, exactly like
 * `rebuildRouteStats`.
 *
 * Rows never leave ClickHouse: each detector runs as `INSERT ... SELECT`
 * against the staging table, not as a read-then-write through JavaScript.
 */

/** Columns the detectors supply. `event_id` is MATERIALIZED and must NOT be
 * named here — the table derives it. Listing them explicitly is what makes
 * that possible, and it is also what makes a column reordering in the detector
 * SQL a loud error rather than a silently transposed table. */
export const INSERT_COLUMNS = [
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
] as const;

export interface DetectorRunStat {
  kind: EventKind;
  events: number;
  elapsedMs: number;
}

export interface RebuildFlightEventsParams {
  /** Inclusive ISO 8601 start. Defaults to the demo Window at the call site. */
  from: string;
  /** Exclusive ISO 8601 end. */
  to: string;
  /**
   * Called after each detector lands, so a caller can log progress while the
   * rebuild is still running. A rebuild that only reports at the end is not
   * legible while you are tuning a threshold, which is the whole point of
   * running this repeatedly.
   */
  onDetector?: (stat: DetectorRunStat) => void;
  /**
   * Table the detectors read State Vectors from. `states` in production; the
   * tests point it elsewhere to prove that a failing detector cannot publish a
   * partial table. Same seam, and same identifier validation, as ticket 05.
   */
  source?: string;
  /**
   * How this run's Events reach `flight_events`:
   *
   * - "append" (default): accumulate into the retained history. The window's
   *   Events are INSERTed, and ReplacingMergeTree collapses whatever this run
   *   shares with earlier ones (keeping the most complete by `ended_at`). This
   *   is what the live schedule uses — every 2 minutes, over an overlapping
   *   lookback — so the table grows a durable record instead of holding only
   *   the latest window.
   * - "replace": EXCHANGE a freshly built table into place, discarding every
   *   prior Event. For a clean wipe while tuning detector thresholds, where a
   *   growing table would mix old thresholds' output with new.
   */
  mode?: "append" | "replace";
}

export interface RebuildFlightEventsResult {
  stats: DetectorRunStat[];
  total: number;
  elapsedMs: number;
  /**
   * Kinds that produced no Events at all. Over an interval the size of the
   * Window this is almost certainly a broken threshold rather than a quiet
   * sky, so it is surfaced as data instead of being left for someone to
   * notice in a count.
   */
  emptyKinds: EventKind[];
}

/**
 * Runs every detector into a staging table and EXCHANGEs it into place.
 *
 * **Idempotent by construction**: the staging table is dropped and recreated,
 * filled, then swapped. Re-running over the same interval replaces the table
 * rather than appending to it, so there is no double-counting and no
 * de-duplication step to get wrong.
 *
 * **All-or-nothing**: a detector that throws propagates before the EXCHANGE,
 * so `flight_events` keeps its previous contents. The half-filled staging
 * table is left behind deliberately — it is the evidence for why the run
 * failed.
 *
 * The interval is validated here rather than trusted from the task payload:
 * `assertInterval` is what stops an open-ended range turning into an
 * unbounded scan over every partition in `states`.
 */
export async function rebuildFlightEvents(
  client: ClickHouseClient,
  { from, to, onDetector, source, mode = "append" }: RebuildFlightEventsParams,
): Promise<RebuildFlightEventsResult> {
  const { fromEpoch, toEpoch } = assertInterval(from, to);
  const startedMs = Date.now();
  const stats: DetectorRunStat[] = [];

  const fill = async (staging: string) => {
    // Sequential, not concurrent: the detectors are window-function passes
    // over the same `states` range, so running them in parallel contends for
    // the same memory rather than finishing sooner. Sequential also means a
    // failure names the detector that failed.
    for (const kind of EVENT_KINDS) {
      const detectorStartedMs = Date.now();
      await client.command({
        query: `
          INSERT INTO ${staging} (${INSERT_COLUMNS.join(", ")})
          ${DETECTOR_SQL[kind](source)}
        `,
        query_params: { fromEpoch, toEpoch },
        clickhouse_settings: {
          wait_end_of_query: 1,
          // Keep the connection alive if a wider interval ever pushes a
          // detector past a load balancer's idle timeout.
          send_progress_in_http_headers: 1,
          http_headers_progress_interval_ms: "20000",
        },
      });
      // Counted from the staging table rather than read off the insert summary:
      // what matters is the rows this run actually produced (in append mode,
      // before the engine dedups them against the retained history). Same
      // access path (`kind` is the first sort-key column) the ranking uses.
      const stat: DetectorRunStat = {
        kind,
        events: await countKind(client, staging, kind),
        elapsedMs: Date.now() - detectorStartedMs,
      };
      stats.push(stat);
      onDetector?.(stat);
    }
  };

  if (mode === "append") {
    // The live path: accumulate into the retained history. staging is a
    // transient build buffer (dropped after the INSERT); dedup lives in the
    // target's ReplacingMergeTree, not here.
    await accumulateViaStaging(client, "flight_events", INSERT_COLUMNS, fill);
  } else {
    // Clean rebuild: EXCHANGE a fresh table into place. Unlike
    // `rebuildRouteStats`, the staging copy is KEPT — after the swap it holds
    // the previous set of Events, a one-level undo for a threshold change that
    // turned out wrong, which is the exact failure mode of tuning detectors
    // repeatedly. It costs nothing: the next rebuild drops it first thing.
    await publishViaStaging(client, "flight_events", fill, {
      dropStagingAfter: false,
    });
  }

  return {
    stats,
    total: stats.reduce((sum, stat) => sum + stat.events, 0),
    elapsedMs: Date.now() - startedMs,
    emptyKinds: stats.filter((stat) => stat.events === 0).map((stat) => stat.kind),
  };
}

async function countKind(
  client: ClickHouseClient,
  table: string,
  kind: EventKind,
): Promise<number> {
  const resultSet = await client.query({
    query: `SELECT count() AS events FROM ${table} WHERE kind = {kind: String}`,
    format: "JSONEachRow",
    query_params: { kind },
  });
  const [row] = await resultSet.json<{ events: string }>();
  // count() is UInt64 and arrives as a quoted string; Number() is safe at
  // these magnitudes (hundreds of Events per Window) but the parse is
  // explicit so it does not look like an accident.
  return Number(row?.events ?? 0);
}
