import { clickhouse } from "../client";
import {
  assertBoundingBox,
  assertIntInRange,
  assertInterval,
  type BoundingBoxParams,
} from "./validate";

export interface TrafficDensityRow {
  /** Geohash-5 cell identifier (~4.9 km × 4.9 km). */
  cell: string;
  /** Longitude of the cell centre, from geohashDecode. */
  lon: number;
  /** Latitude of the cell centre, from geohashDecode. */
  lat: number;
  /** State Vectors observed in the cell over the window. */
  count: number;
}

export interface TrafficDensityParams {
  bbox?: BoundingBoxParams;
  /**
   * Lookback window, in [1, 1440] minutes. Mutually exclusive with
   * `from`/`to`, the same contract as queryLivePlanes.
   */
  sinceMinutes?: number;
  /** Inclusive ISO 8601 start of an absolute interval. Give with `to`. */
  from?: string | null;
  /** Exclusive ISO 8601 end of an absolute interval. Give with `from`. */
  to?: string | null;
  /** In [1, 20000]. */
  limit?: number;
}

const DEFAULT_SINCE_MINUTES = 60;

/** An hour of CONUS traffic touches ~150k distinct cells, but only ~13k see
 * five or more State Vectors (measured 2026-07-22) — the rest is en-route
 * dust one observation deep. ORDER BY count DESC + this cap keeps every cell
 * with visible weight and drops only that tail, bounding the payload the
 * heatmap has to swallow to ~20k features regardless of window length. */
const DEFAULT_LIMIT = 20_000;

/**
 * State-Vector counts per geohash-5 cell over a window — the read behind the
 * TrafficDensity heatmap.
 *
 * Reads `traffic_density`, the SummingMergeTree kept per (cell, minute) by
 * `traffic_density_mv`, so the cost is O(#cell-minutes) no matter how much
 * history `states` accumulates. `sum(state_vectors)` + GROUP BY is mandatory
 * on a SummingMergeTree: rows the background merge has not collapsed yet are
 * partial sums, never facts.
 *
 * Cell centres come from `geohashDecode(cell)`, which returns
 * `(longitude, latitude)` — verified against the live server; `.1` is lon.
 * The bbox filters those decoded centres in HAVING rather than WHERE so the
 * decode runs once per cell group, not once per cell-minute row.
 *
 * The lookback is minutes, not seconds: density is a per-minute aggregate, so
 * sub-minute resolution does not exist here. Its 1440-minute cap matches the
 * 24 h `MAX_INTERVAL_SECONDS` that assertInterval enforces on `from`/`to` —
 * which is also why this resolves time inline instead of via resolveTimeWindow,
 * whose lookback bound is hardcoded to Livemap's 3600 seconds.
 */
export async function queryTrafficDensity({
  bbox,
  sinceMinutes,
  from,
  to,
  limit = DEFAULT_LIMIT,
}: TrafficDensityParams = {}): Promise<TrafficDensityRow[]> {
  const hasInterval = from != null || to != null;
  if (hasInterval && sinceMinutes !== undefined) {
    throw new RangeError(
      "sinceMinutes and from/to are mutually exclusive: sinceMinutes is a " +
        "lookback from now, from/to is an absolute interval. Pass one.",
    );
  }
  assertIntInRange("limit", limit, 1, DEFAULT_LIMIT);
  if (bbox) assertBoundingBox(bbox);

  let timeFilter: string;
  let timeParams: Record<string, number>;
  if (hasInterval) {
    const interval = assertInterval(from, to);
    timeFilter = `minute >= toDateTime({fromEpoch: UInt32})
        AND minute <  toDateTime({toEpoch: UInt32})`;
    timeParams = { fromEpoch: interval.fromEpoch, toEpoch: interval.toEpoch };
  } else {
    const minutes = sinceMinutes ?? DEFAULT_SINCE_MINUTES;
    assertIntInRange("sinceMinutes", minutes, 1, 1440);
    timeFilter = `minute >= now() - toIntervalMinute({since: UInt32})`;
    timeParams = { since: minutes };
  }

  const bboxFilter = bbox
    ? `HAVING lat BETWEEN {latMin: Float64} AND {latMax: Float64}
       AND lon BETWEEN {lonMin: Float64} AND {lonMax: Float64}`
    : "";

  const resultSet = await clickhouse().query({
    query: `
      SELECT
          cell,
          geohashDecode(cell).1 AS lon,
          geohashDecode(cell).2 AS lat,
          sum(state_vectors) AS count
      FROM traffic_density
      WHERE ${timeFilter}
      GROUP BY cell
      ${bboxFilter}
      ORDER BY count DESC
      LIMIT {limit: UInt32}
    `,
    format: "JSONEachRow",
    query_params: { ...timeParams, ...bbox, limit },
  });
  return resultSet.json<TrafficDensityRow>();
}

export interface TrafficDensityCoverage {
  /** Epoch seconds UTC of the earliest density minute, or null if empty. */
  fromEpoch: number | null;
  /** Epoch seconds UTC of the latest density minute, or null if empty. */
  toEpoch: number | null;
}

/**
 * The span of time `traffic_density` actually holds.
 *
 * The same truthful-empty contract as queryStatesCoverage, but read from the
 * density table itself: `traffic_density_mv` was created without a backfill,
 * so density coverage can start later than `states` coverage — quoting the
 * states span here would claim density for minutes that were never counted.
 */
export async function queryTrafficDensityCoverage(): Promise<TrafficDensityCoverage> {
  const resultSet = await clickhouse().query({
    query: `
      SELECT
          toUnixTimestamp(min(minute)) AS fromEpoch,
          toUnixTimestamp(max(minute)) AS toEpoch
      FROM traffic_density
    `,
    format: "JSONEachRow",
  });
  const [row] = await resultSet.json<TrafficDensityCoverage>();
  // An empty table yields the DateTime epoch (0), which is not coverage.
  const empty = !row?.fromEpoch;
  return {
    fromEpoch: empty ? null : row.fromEpoch,
    toEpoch: empty ? null : row.toEpoch,
  };
}
