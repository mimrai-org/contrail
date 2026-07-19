-- STD-04: `flights` is static after the seed, so aggregating its 66M rows on
-- every queryTopRoutes call (~4 s) buys no freshness. This derived table is
-- rebuilt from `flights` after each seed (src/route-stats.ts, staging +
-- EXCHANGE) and holds one row per (origin, destination) — a few tens of
-- thousands of rows, so any sort/limit on it is trivial.
--
-- Coordinates are Nullable ON PURPOSE (STD-08): the flightlist CSV loses
-- missing positions to the Float64 default 0 (input_format_null_as_default),
-- and a (0,0) pair is open ocean, never an airport. The rebuild treats
-- (0,0) pairs as absent (avgOrNullIf), so here NULL means "no known
-- coordinate" — semantically distinct from a real value, which is exactly
-- the case schema-types-avoid-nullable carves out.
CREATE TABLE IF NOT EXISTS route_stats (
    origin String,
    destination String,
    o_lon Nullable(Float64),
    o_lat Nullable(Float64),
    d_lon Nullable(Float64),
    d_lat Nullable(Float64),
    flights UInt32
)
ENGINE = MergeTree
ORDER BY (origin, destination)
