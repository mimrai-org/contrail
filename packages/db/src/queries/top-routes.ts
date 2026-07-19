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
}

/**
 * Rutas más voladas de `flights`, con las coordenadas de cada aeropuerto
 * derivadas del propio dataset (promedio de despegues/aterrizajes).
 */
export async function queryTopRoutes({ limit = 300 }: TopRoutesParams = {}): Promise<
  RouteRow[]
> {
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
      GROUP BY origin, destination
      ORDER BY flights DESC
      LIMIT {limit: UInt32}
    `,
    format: "JSONEachRow",
    query_params: { limit },
  });
  return resultSet.json<RouteRow>();
}
