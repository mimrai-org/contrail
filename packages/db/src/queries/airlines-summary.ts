import { clickhouse } from "../client";
import { formatScanBadge, readScanStats, type ScanStats } from "../scan-stats";
import { assertIntInRange } from "./validate";

export interface AirlineImpactRow {
  /** Three-letter ICAO callsign prefix, e.g. "SWA", "DAL", "RYR". */
  airline: string;
  flights2019: number;
  flights2020: number;
  /** 2020 vs 2019, percent. Negative = shrank. */
  dropPct: number;
  /** 2021-H1 volume as a percent of 2019-H1 — how much of the airline came back. */
  recoveryPct: number;
}

export interface AirlinesSummaryParams {
  /** How many of the busiest airlines (by 2019 volume) to compare. In [1, 20]. */
  top?: number;
}

export interface AirlinesSummary {
  airlines: AirlineImpactRow[];
  scan: ScanStats;
  /** Pre-rendered badge, e.g. `1.1K airline-months scanned · 6 ms · ClickHouse`. */
  scanBadge: string;
}

/**
 * How the busiest airlines weathered COVID, served from airline_stats_monthly
 * (STD-04). Backs the agent's summarizeAirlines tool — a compact comparison
 * the model can quote, while AirlineTrends draws the full curves itself.
 */
export async function querySummarizeAirlines({
  top = 8,
}: AirlinesSummaryParams = {}): Promise<AirlinesSummary> {
  assertIntInRange("top", top, 1, 20);

  const resultSet = await clickhouse().query({
    query: `
      SELECT
          airline,
          toUInt32(sumIf(flights, toYear(month) = 2019)) AS flights2019,
          toUInt32(sumIf(flights, toYear(month) = 2020)) AS flights2020,
          toUInt32(sumIf(flights, month <  toDate('2019-07-01'))) AS flights2019H1,
          toUInt32(sumIf(flights, month >= toDate('2021-01-01'))) AS flights2021H1
      FROM airline_stats_monthly
      GROUP BY airline
      HAVING flights2019 > 0
      ORDER BY flights2019 DESC
      LIMIT {top: UInt32}
    `,
    format: "JSONEachRow",
    query_params: { top },
  });

  // Before json(): the headers carry the statistics, and consuming the stream
  // first makes it easy to lose the ResultSet that holds them.
  const scan = readScanStats(resultSet);
  const raw = await resultSet.json<{
    airline: string;
    flights2019: number;
    flights2020: number;
    flights2019H1: number;
    flights2021H1: number;
  }>();

  return {
    airlines: raw.map((row) => ({
      airline: row.airline,
      flights2019: row.flights2019,
      flights2020: row.flights2020,
      dropPct:
        Math.round(
          ((row.flights2020 - row.flights2019) / row.flights2019) * 1000,
        ) / 10,
      recoveryPct:
        row.flights2019H1 === 0
          ? 0
          : Math.round((row.flights2021H1 / row.flights2019H1) * 1000) / 10,
    })),
    scan,
    // "airline-months": airline_stats_monthly holds one row per airline per
    // month, and that pair is what this query actually reads. "flights" would
    // claim the scan the rollup exists to avoid paying live.
    scanBadge: formatScanBadge(scan, "airline-months"),
  };
}
