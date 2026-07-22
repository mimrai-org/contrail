import { clickhouse } from "../client";
import {
  formatScanBadge,
  mergeScanStats,
  readScanStats,
  type ScanStats,
} from "../scan-stats";
import type { BoundingBoxParams } from "./live-planes";

export interface AirspaceSummaryRow {
  aircraft: number;
  altitude_p50: number | null;
  altitude_p95: number | null;
  velocity_p50: number | null;
  countries: { country: string; aircraft: number }[];
  /** What the two queries behind this summary actually touched, summed. */
  scan: ScanStats;
  /** Pre-rendered badge, e.g. `41K positions scanned · 12 ms · ClickHouse`. */
  scanBadge: string;
}

export interface AirspaceSummaryParams {
  bbox?: BoundingBoxParams;
  /** Lookback window; at the 60 s ingestion cadence, 120 s guarantees ≥1 poll. */
  sinceSeconds?: number;
}

/**
 * Aggregate shape of the airspace right now — never the rows themselves.
 *
 * This backs the agent's `summarizeAirspace` tool, so the result has to stay
 * small enough to sit in a model context: a handful of scalars plus the top
 * three countries. The full state vectors reach the map by a different route
 * entirely (the web read API), which is what keeps thousands of aircraft out
 * of the conversation.
 *
 * Like queryLivePlanes, the latest vector per aircraft is selected FIRST, so
 * on_ground and the bbox filter the *latest* vector rather than the whole
 * window (audit DB-04). Percentiles ignore NULL telemetry rather than reading
 * it as zero (audit JOBS-05).
 */
export async function querySummarizeAirspace({
  bbox,
  sinceSeconds = 120,
}: AirspaceSummaryParams = {}): Promise<AirspaceSummaryRow> {
  const bboxFilter = bbox
    ? `AND lat BETWEEN {latMin: Float64} AND {latMax: Float64}
       AND lon BETWEEN {lonMin: Float64} AND {lonMax: Float64}`
    : "";

  const resultSet = await clickhouse().query({
    query: `
      SELECT
          toUInt32(count())                        AS aircraft,
          quantileIf(0.5)(geo_altitude, geo_altitude IS NOT NULL) AS altitude_p50,
          quantileIf(0.95)(geo_altitude, geo_altitude IS NOT NULL) AS altitude_p95,
          quantileIf(0.5)(velocity, velocity IS NOT NULL)         AS velocity_p50
      FROM
      (
          SELECT lat, lon, geo_altitude, velocity, on_ground
          FROM states
          WHERE ts > now() - toIntervalSecond({since: UInt32})
          ORDER BY ts DESC
          LIMIT 1 BY icao24
      )
      WHERE on_ground = 0
        ${bboxFilter}
    `,
    format: "JSONEachRow",
    query_params: { since: sinceSeconds, ...bbox },
  });

  // Before json(): the headers are what carry the statistics, and consuming
  // the stream first makes it easy to lose the ResultSet that holds them.
  const summaryScan = readScanStats(resultSet);
  const [row] = await resultSet.json<
    Omit<AirspaceSummaryRow, "countries" | "scan" | "scanBadge">
  >();

  const countriesSet = await clickhouse().query({
    query: `
      SELECT origin_country AS country, toUInt32(count()) AS aircraft
      FROM
      (
          SELECT lat, lon, origin_country, on_ground
          FROM states
          WHERE ts > now() - toIntervalSecond({since: UInt32})
          ORDER BY ts DESC
          LIMIT 1 BY icao24
      )
      WHERE on_ground = 0
        ${bboxFilter}
      GROUP BY country
      ORDER BY aircraft DESC
      LIMIT 3
    `,
    format: "JSONEachRow",
    query_params: { since: sinceSeconds, ...bbox },
  });

  // The countries query only starts after the first one is consumed, so the
  // elapsed times sum — mergeScanStats's sequential default.
  const scan = mergeScanStats([summaryScan, readScanStats(countriesSet)]);

  return {
    aircraft: row?.aircraft ?? 0,
    altitude_p50: row?.altitude_p50 ?? null,
    altitude_p95: row?.altitude_p95 ?? null,
    velocity_p50: row?.velocity_p50 ?? null,
    countries: await countriesSet.json<{ country: string; aircraft: number }>(),
    scan,
    // "positions": both scans read `states`, one row per position report —
    // the same unit the ranking badge uses over the same table.
    scanBadge: formatScanBadge(scan, "positions"),
  };
}
