-- Feeds states_latest from every live insert into states (query-mv-incremental).
-- Explicit column list so a future column added to either table cannot
-- silently shift positions.
CREATE MATERIALIZED VIEW IF NOT EXISTS states_latest_mv TO states_latest AS
SELECT
    ts,
    icao24,
    callsign,
    origin_country,
    lon,
    lat,
    baro_altitude,
    geo_altitude,
    velocity,
    heading,
    vertical_rate,
    on_ground
FROM states
