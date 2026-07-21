import { clickhouse } from "../client";
import {
  assertBoundingBox,
  resolveTimeWindow,
  type BoundingBoxParams,
} from "./validate";

export type { BoundingBoxParams };

export interface LivePlaneRow {
  icao24: string;
  callsign: string;
  origin_country: string;
  lon: number;
  lat: number;
  /** null = telemetry absent from the State Vector (it is not 0). */
  geo_altitude: number | null;
  velocity: number | null;
  heading: number | null;
  /** Epoch in UTC seconds of the State Vector. */
  ts: number;
}

export interface LivePlanesParams {
  bbox?: BoundingBoxParams;
  /**
   * Lookback window, in [1, 3600] seconds. Mutually exclusive with
   * `from`/`to` — see resolveTimeWindow.
   */
  sinceSeconds?: number;
  /** Inclusive ISO 8601 start of an absolute interval. Give with `to`. */
  from?: string | null;
  /** Exclusive ISO 8601 end of an absolute interval. Give with `from`. */
  to?: string | null;
}

/** Default lookback (STD-06): the degraded single-account cadence is 120 s
 * (ADR-0005) and a poll adds OAuth + fetch + parse + insert on top, so 120 s
 * does NOT guarantee a poll landed inside the window. 2× the degraded
 * cadence absorbs one full degraded interval plus poll latency. */
const DEFAULT_SINCE_SECONDS = 240;

/**
 * Last known State Vector of each airborne aircraft within the window.
 *
 * Reads `states_latest` (one row per aircraft kept by MV + ReplacingMergeTree,
 * STD-02) so the cost is O(#aircraft) no matter how much history `states`
 * accumulates; `states` keeps serving replay/trajectories. LIMIT 1 BY
 * deduplicates versions that background merges have not collapsed yet.
 *
 * The latest vector per aircraft is selected FIRST, and on_ground/bbox
 * filter that latest vector, not the whole window. Filtering before picking
 * the latest would resurrect an older airborne position for a plane that has
 * since landed or left the box (audit DB-04).
 *
 * An explicit `from`/`to` reads `states` instead. That is not a tuning choice:
 * `states_latest` is a ReplacingMergeTree collapsed on `icao24`, so it holds
 * exactly one row per aircraft and has no history to offer an interval that
 * ended in the past. `states` is `ORDER BY (icao24, ts)` and partitioned by
 * day, so the interval scan is bounded by the partitions it touches.
 */
export async function queryLivePlanes({
  bbox,
  sinceSeconds,
  from,
  to,
}: LivePlanesParams = {}): Promise<LivePlaneRow[]> {
  const window = resolveTimeWindow(
    { from, to, sinceSeconds },
    DEFAULT_SINCE_SECONDS,
  );
  if (bbox) assertBoundingBox(bbox);
  const bboxFilter = bbox
    ? `AND lat BETWEEN {latMin: Float64} AND {latMax: Float64}
       AND lon BETWEEN {lonMin: Float64} AND {lonMax: Float64}`
    : "";

  const source =
    window.kind === "since"
      ? `FROM states_latest
          WHERE ts >= now() - toIntervalSecond({since: UInt32})`
      : `FROM states
          WHERE ts >= toDateTime({fromEpoch: UInt32})
            AND ts <  toDateTime({toEpoch: UInt32})`;

  const timeParams =
    window.kind === "since"
      ? { since: window.sinceSeconds }
      : { fromEpoch: window.fromEpoch, toEpoch: window.toEpoch };

  const resultSet = await clickhouse().query({
    query: `
      SELECT
          icao24,
          callsign,
          origin_country,
          lon,
          lat,
          geo_altitude,
          velocity,
          heading,
          toUnixTimestamp(ts) AS ts
      FROM
      (
          SELECT
              icao24,
              callsign,
              origin_country,
              lon,
              lat,
              geo_altitude,
              velocity,
              heading,
              ts,
              on_ground
          ${source}
          ORDER BY ts DESC
          LIMIT 1 BY icao24
      )
      WHERE on_ground = 0
        ${bboxFilter}
    `,
    format: "JSONEachRow",
    query_params: { ...timeParams, ...bbox },
  });
  return resultSet.json<LivePlaneRow>();
}

export interface StatesCoverage {
  /** Epoch seconds UTC of the earliest recorded State Vector, or null if empty. */
  fromEpoch: number | null;
  /** Epoch seconds UTC of the latest recorded State Vector, or null if empty. */
  toEpoch: number | null;
}

/**
 * The span of time `states` actually holds.
 *
 * Called only when an explicit interval came back empty, so that the caller
 * can say *why* it was empty. An empty interval is a fact about coverage, not
 * a failure — reporting it as an error would teach the agent to retry a
 * question that can never succeed.
 */
export async function queryStatesCoverage(): Promise<StatesCoverage> {
  const resultSet = await clickhouse().query({
    query: `
      SELECT
          toUnixTimestamp(min(ts)) AS fromEpoch,
          toUnixTimestamp(max(ts)) AS toEpoch
      FROM states
    `,
    format: "JSONEachRow",
  });
  const [row] = await resultSet.json<StatesCoverage>();
  // An empty table yields the DateTime epoch (0), which is not coverage.
  const empty = !row?.fromEpoch;
  return {
    fromEpoch: empty ? null : row.fromEpoch,
    toEpoch: empty ? null : row.toEpoch,
  };
}
