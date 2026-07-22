import { clickhouse } from "../client";
import {
  formatScanBadge,
  mergeScanStats,
  readScanStats,
  type ScanStats,
} from "../scan-stats";
import { DEAD_ROUTE_MIN_FLIGHTS_2019 } from "./dead-routes";

export interface CovidImpactSummary {
  /** Total flights per month across the whole dataset, in month order. */
  monthly: { month: string; flights: number }[];
  /** Busiest day on record — the pre-COVID high-water mark. */
  peakDay: { date: string; flights: number };
  /**
   * Quietest day of 2020 — scoped to 2020 on purpose: the global minimum is
   * a 2019 ingestion gap in the source data (2019-09-22), not a real quiet
   * day, and must never be quoted as one.
   */
  troughDay2020: { date: string; flights: number };
  /** Deepest year-over-year monthly drop: the trough month of 2020 vs the same month of 2019. */
  drop: { month: string; vsMonth: string; pct: number };
  /** The dataset's final month vs the same month of 2019 — how far recovery got. */
  latest: { month: string; vsMonth: string; pct: number };
  routes: {
    active2019: number;
    active2021H1: number;
    /** Routes with >= minFlights2019 flights in 2019 and zero in 2021-H1. */
    gone: number;
    minFlights2019: number;
  };
  /** What the five queries above actually touched, summed. */
  scan: ScanStats;
  /**
   * The badge string, ready to copy into `ScanBadge` unaltered.
   *
   * Note what this number is *not*: the 66M-row figure ticket 11 measured over
   * `flights`. That scan is what building route_stats_monthly costs, once —
   * the rollup exists precisely so the demo does not pay it live. Quoting it
   * here would describe work this request did not do, which is the one thing
   * the scan badge exists to make impossible.
   */
  scanBadge: string;
}

function yoyPct(current: number, baseline: number): number {
  if (baseline === 0) return 0;
  return Math.round(((current - baseline) / baseline) * 1000) / 10;
}

/**
 * The headline shape of the COVID collapse, computed from the derived tables
 * (STD-04) — flight_counts_daily for the curve and its extremes,
 * route_stats_monthly for what happened to the network. Backs the agent's
 * summarizeCovidImpact tool: every number the model states about the era
 * comes from here.
 */
export async function queryCovidImpact(): Promise<CovidImpactSummary> {
  // The five queries are independent, so they are fired concurrently and the
  // caller waits on the slowest rather than the sum. Because they overlap on
  // the wall clock, mergeScanStats is told to take the max elapsed below, or
  // the badge would overstate the time.
  const [monthlySet, peakSet, troughSet, routesSet, goneSet] = await Promise.all(
    [
      clickhouse().query({
        query: `
          SELECT
              formatDateTime(toStartOfMonth(day), '%Y-%m') AS month,
              toUInt32(sum(flights)) AS flights
          FROM flight_counts_daily
          GROUP BY month
          ORDER BY month
        `,
        format: "JSONEachRow",
      }),
      clickhouse().query({
        query: `
          SELECT toString(day) AS date, flights
          FROM flight_counts_daily
          ORDER BY flights DESC
          LIMIT 1
        `,
        format: "JSONEachRow",
      }),
      clickhouse().query({
        query: `
          SELECT toString(day) AS date, flights
          FROM flight_counts_daily
          WHERE toYear(day) = 2020
          ORDER BY flights ASC
          LIMIT 1
        `,
        format: "JSONEachRow",
      }),
      clickhouse().query({
        query: `
          SELECT
              toUInt32(uniqExactIf((origin, destination), toYear(month) = 2019)) AS active2019,
              toUInt32(uniqExactIf((origin, destination), month >= toDate('2021-01-01'))) AS active2021H1
          FROM route_stats_monthly
          WHERE origin != destination
        `,
        format: "JSONEachRow",
      }),
      clickhouse().query({
        query: `
          SELECT toUInt32(count()) AS gone
          FROM (
              SELECT origin, destination
              FROM route_stats_monthly
              WHERE origin != destination
              GROUP BY origin, destination
              HAVING sumIf(flights, toYear(month) = 2019) >= {minFlights: UInt32}
                 AND sumIf(flights, month >= toDate('2021-01-01')) = 0
          )
        `,
        format: "JSONEachRow",
        query_params: { minFlights: DEAD_ROUTE_MIN_FLIGHTS_2019 },
      }),
    ],
  );

  // Read before any json(), for the reason given in readScanStats: the headers
  // carry the numbers and consuming a stream loses its ResultSet. Order matches
  // the queries above.
  const scans: ScanStats[] = [
    readScanStats(monthlySet),
    readScanStats(peakSet),
    readScanStats(troughSet),
    readScanStats(routesSet),
    readScanStats(goneSet),
  ];

  const [monthly, peakRows, troughRows, routeRows, goneRows] = await Promise.all(
    [
      monthlySet.json<{ month: string; flights: number }>(),
      peakSet.json<{ date: string; flights: number }>(),
      troughSet.json<{ date: string; flights: number }>(),
      routesSet.json<{ active2019: number; active2021H1: number }>(),
      goneSet.json<{ gone: number }>(),
    ],
  );
  const [peakDay] = peakRows;
  const [troughDay2020] = troughRows;
  const [routeTotals] = routeRows;
  const [{ gone } = { gone: 0 }] = goneRows;

  const byMonth = new Map(monthly.map((m) => [m.month, m.flights]));
  const months2020 = monthly.filter((m) => m.month.startsWith("2020-"));
  const trough = months2020.reduce(
    (min, m) => (m.flights < min.flights ? m : min),
    months2020[0] ?? { month: "2020-04", flights: 0 },
  );
  const troughBaselineMonth = trough.month.replace("2020-", "2019-");
  const last = monthly[monthly.length - 1] ?? { month: "", flights: 0 };
  const lastBaselineMonth = last.month.replace(/^\d{4}/, "2019");

  const scan = mergeScanStats(scans, { concurrent: true });

  return {
    monthly,
    peakDay: peakDay ?? { date: "", flights: 0 },
    troughDay2020: troughDay2020 ?? { date: "", flights: 0 },
    drop: {
      month: trough.month,
      vsMonth: troughBaselineMonth,
      pct: yoyPct(trough.flights, byMonth.get(troughBaselineMonth) ?? 0),
    },
    latest: {
      month: last.month,
      vsMonth: lastBaselineMonth,
      pct: yoyPct(last.flights, byMonth.get(lastBaselineMonth) ?? 0),
    },
    routes: {
      active2019: routeTotals?.active2019 ?? 0,
      active2021H1: routeTotals?.active2021H1 ?? 0,
      gone,
      minFlights2019: DEAD_ROUTE_MIN_FLIGHTS_2019,
    },
    scan,
    // "flights": every table behind this summary is one row per flight, unlike
    // the ranking's per-position `states`.
    scanBadge: formatScanBadge(scan, "flights"),
  };
}
