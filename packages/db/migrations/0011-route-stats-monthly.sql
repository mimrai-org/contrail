-- Monthly companion to route_stats (STD-04): `flights` spans 2019-01 to
-- 2021-06, which brackets the COVID collapse, but route_stats flattens that
-- temporal dimension away. This table keeps it: one row per
-- (origin, destination, month) with the month's flight count — the substrate
-- for the timeline Routemap, the dead-routes report and the COVID tools.
--
-- No coordinates here: they are route-level facts that already live in
-- route_stats, so monthly readers join against it instead of denormalising
-- ~5.5M rows worth of duplicate Nullable coords.
--
-- Rebuilt from `flights` after each seed (src/monthly-stats.ts, staging +
-- EXCHANGE), same lifecycle as route_stats.
CREATE TABLE IF NOT EXISTS route_stats_monthly (
    month Date,
    origin String,
    destination String,
    flights UInt32
)
ENGINE = MergeTree
ORDER BY (origin, destination, month)
