-- Backfill: the MV in 0007 only sees inserts from its creation onwards; this
-- copies the pre-existing latest state per aircraft. Runs after 0007 so a row
-- inserted in between is captured by both — the duplicate is harmless:
-- ReplacingMergeTree collapses it and readers deduplicate anyway, which also
-- makes an accidental re-run of this INSERT semantically idempotent.
INSERT INTO states_latest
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
ORDER BY ts DESC
LIMIT 1 BY icao24
