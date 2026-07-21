import { clickhouse } from "../client";
import { assertIcao24, assertInterval, assertIntInRange } from "./validate";

export interface TrajectoryVector {
  /** Epoch in UTC seconds of the State Vector. */
  ts: number;
  lon: number;
  lat: number;
  /** null = telemetry absent from the State Vector (it is not 0). ~8% null. */
  baro_altitude: number | null;
  velocity: number | null;
  heading: number | null;
  vertical_rate: number | null;
  /** 0 | 1, matching StateInsert — ClickHouse stores UInt8, not a boolean. */
  on_ground: 0 | 1;
}

export interface TrajectoryParams {
  icao24: string;
  /** Inclusive ISO 8601 start. Required — a Trajectory has no default interval. */
  from: string;
  /** Exclusive ISO 8601 end. */
  to: string;
  /** Vectors to return, in [1, MAX_TRAJECTORY_VECTORS]. */
  limit?: number;
}

/**
 * Hard ceiling on one Trajectory read.
 *
 * At the observed p50 cadence of 25 s, a five-hour orbiter — the longest thing
 * the detectors will surface — is roughly 700 vectors. 2,000 leaves headroom
 * for a dense sampler without letting a wide interval stream an unbounded
 * result into a browser that has to draw every point.
 */
export const MAX_TRAJECTORY_VECTORS = 2000;

export interface TrajectoryResult {
  vectors: TrajectoryVector[];
  /**
   * True when the interval holds more vectors than `limit`. The caller must
   * say so rather than silently drawing a path that stops early — a truncated
   * Trajectory and an aircraft that left coverage look identical on a map.
   */
  truncated: boolean;
}

/**
 * One aircraft's ordered State Vectors across an interval — a **Trajectory**,
 * the unit of replay.
 *
 * `states` is `ORDER BY (icao24, ts)`, so an equality on `icao24` plus a range
 * on `ts` is a contiguous primary-key range read: a 40-minute interval touches
 * a single granule (~4 ms measured). If this ever approaches 100 ms, the WHERE
 * clause has lost that access path — look there, not at the hardware.
 *
 * Deliberately does NOT deduplicate or smooth. The detectors (ticket 05)
 * compute their Events on these same raw vectors, so smoothing here and not
 * there would drift the event markers off the drawn path.
 */
export async function queryTrajectory({
  icao24,
  from,
  to,
  limit = MAX_TRAJECTORY_VECTORS,
}: TrajectoryParams): Promise<TrajectoryResult> {
  const address = assertIcao24(icao24);
  const { fromEpoch, toEpoch } = assertInterval(from, to);
  assertIntInRange("limit", limit, 1, MAX_TRAJECTORY_VECTORS);

  const resultSet = await clickhouse().query({
    query: `
      SELECT
          toUnixTimestamp(ts) AS ts,
          lon,
          lat,
          baro_altitude,
          velocity,
          heading,
          vertical_rate,
          on_ground
      FROM states
      WHERE icao24 = {icao24: String}
        AND ts >= toDateTime({fromEpoch: UInt32})
        AND ts <  toDateTime({toEpoch: UInt32})
      ORDER BY ts ASC
      LIMIT {limit: UInt32}
    `,
    format: "JSONEachRow",
    // One row beyond the cap is how truncation is detected. A COUNT(*) over
    // the same range would double the work to learn one bit.
    query_params: { icao24: address, fromEpoch, toEpoch, limit: limit + 1 },
  });

  const rows = await resultSet.json<TrajectoryVector>();
  return {
    vectors: rows.slice(0, limit),
    truncated: rows.length > limit,
  };
}
