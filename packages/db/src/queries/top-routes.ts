import { clickhouse } from "../client";

export interface RouteRow {
  origin: string;
  destination: string;
  o_lon: number;
  o_lat: number;
  d_lon: number;
  d_lat: number;
  flights: number;
}

export interface TopRoutesParams {
  limit?: number;
  /**
   * Local flights (origin === destination — e.g. training circuits at KDVT)
   * would render as zero-length Arcs on the Routemap, so they are excluded
   * by default (audit DB-07). Opt in explicitly if they carry value.
   */
  includeLocalFlights?: boolean;
}

/**
 * Most flown routes in `flights`, with each airport's coordinates derived
 * from the dataset itself (average of its departures/arrivals).
 */
export async function queryTopRoutes({
  limit = 300,
  includeLocalFlights = false,
}: TopRoutesParams = {}): Promise<RouteRow[]> {
  const localFilter = includeLocalFlights ? "" : "AND origin != destination";
  const resultSet = await clickhouse().query({
    query: `
      SELECT
          origin,
          destination,
          avg(longitude_1) AS o_lon,
          avg(latitude_1)  AS o_lat,
          avg(longitude_2) AS d_lon,
          avg(latitude_2)  AS d_lat,
          toUInt32(count()) AS flights
      FROM flights
      WHERE origin != '' AND destination != ''
        ${localFilter}
      GROUP BY origin, destination
      ORDER BY flights DESC
      LIMIT {limit: UInt32}
    `,
    format: "JSONEachRow",
    query_params: { limit },
  });
  return resultSet.json<RouteRow>();
}
