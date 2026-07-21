-- Monthly flight totals per airline, derived from `flights` (STD-04).
-- "Airline" is the three-letter ICAO callsign prefix (SWA, DAL, RYR…),
-- taken only from callsigns shaped like an airline flight number
-- (^[A-Z]{3}[0-9]) — 73% of the dataset. General-aviation callsigns
-- (tail numbers like N123AB) do not match and are deliberately excluded:
-- a prefix sliced from a registration is not an airline.
--
-- LowCardinality: a few thousand distinct prefixes across 48M rows.
--
-- Rebuilt from `flights` after each seed (src/monthly-stats.ts, staging +
-- EXCHANGE), same lifecycle as route_stats.
CREATE TABLE IF NOT EXISTS airline_stats_monthly (
    month Date,
    airline LowCardinality(String),
    flights UInt32
)
ENGINE = MergeTree
ORDER BY (airline, month)
