import { clickhouse } from "../client";
import { assertBoundingBox, assertIntInRange, type BoundingBoxParams } from "./validate";

/**
 * One day of animatable flights, compacted for the wire: each track is
 * [t0, t1, o_lon, o_lat, d_lon, d_lat], with t0/t1 in seconds relative to
 * the day's 00:00 UTC (t0 can be negative — see migration 0014). Tuples
 * instead of objects because a world day is ~80K flights: the array form is
 * roughly a third of the bytes of keyed JSON.
 */
export interface SwarmDay {
  date: string;
  tracks: number[][];
}

export interface FlightSwarmParams {
  /** "YYYY-MM-DD" within the dataset (2019-01-01 .. 2021-06-30). */
  date: string;
  /** Keep only flights whose origin OR destination falls inside. */
  bbox?: BoundingBoxParams;
  /** In [1000, 100000]. Days above it are down-sampled, not truncated. */
  limit?: number;
}

const DATE_SHAPE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Served from the day-ordered flight_tracks derived table (STD-04) — a
 * contiguous read instead of a 66M-row scan. The hash ORDER BY is a
 * deterministic shuffle: when a day exceeds `limit`, LIMIT takes an unbiased
 * sample of it rather than whatever slice the merge order produced.
 */
export async function queryFlightSwarm({
  date,
  bbox,
  limit = 60000,
}: FlightSwarmParams): Promise<SwarmDay> {
  if (!DATE_SHAPE.test(date)) {
    throw new RangeError(`date must be YYYY-MM-DD, got ${date}`);
  }
  assertIntInRange("limit", limit, 1000, 100000);
  if (bbox) assertBoundingBox(bbox);

  const bboxFilter = bbox
    ? `AND (
         (o_lat BETWEEN {latMin: Float64} AND {latMax: Float64}
          AND o_lon BETWEEN {lonMin: Float64} AND {lonMax: Float64})
         OR
         (d_lat BETWEEN {latMin: Float64} AND {latMax: Float64}
          AND d_lon BETWEEN {lonMin: Float64} AND {lonMax: Float64})
       )`
    : "";

  const resultSet = await clickhouse().query({
    query: `
      SELECT t0, t1, o_lon, o_lat, d_lon, d_lat
      FROM flight_tracks
      WHERE day = {date: Date}
        ${bboxFilter}
      ORDER BY cityHash64(t0, t1, o_lon, d_lat)
      LIMIT {limit: UInt32}
    `,
    format: "JSONEachRow",
    query_params: { date, limit, ...(bbox ?? {}) },
  });

  const rows = await resultSet.json<{
    t0: number;
    t1: number;
    o_lon: number;
    o_lat: number;
    d_lon: number;
    d_lat: number;
  }>();

  return {
    date,
    tracks: rows.map((r) => [r.t0, r.t1, r.o_lon, r.o_lat, r.d_lon, r.d_lat]),
  };
}
