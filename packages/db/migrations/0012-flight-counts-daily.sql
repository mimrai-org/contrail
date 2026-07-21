-- Daily flight totals derived from `flights` (STD-04): ~900 rows covering
-- 2019-01 to 2021-06. Backs the flight-volume TrendChart and the COVID
-- impact tool — the collapse curve at its native resolution, without a
-- 66M-row scan per request.
--
-- Counts ALL observed flights, including those with unknown origin or
-- destination: total traffic volume is the honest headline, and the airport
-- filter only matters when a row must be drawn as a route.
--
-- Rebuilt from `flights` after each seed (src/monthly-stats.ts, staging +
-- EXCHANGE), same lifecycle as route_stats.
CREATE TABLE IF NOT EXISTS flight_counts_daily (
    day Date,
    flights UInt32
)
ENGINE = MergeTree
ORDER BY day
