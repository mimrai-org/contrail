-- RECONSTRUCTED from SHOW CREATE TABLE on 2026-07-21: this migration was
-- applied to the shared ClickHouse (recorded in _migrations at 02:06) from a
-- checkout whose source never landed on main, leaving this directory's
-- history drifted — the migrate runner refuses to proceed when an applied
-- migration has no file. This file restores the invariant; if the original
-- branch merges later, prefer its version of this file (the DDL must match).
--
-- flight_events: live events detected from `states` trajectories (the
-- ORDER BY (icao24, ts) this table's producers scan) — e.g. kind='orbit'
-- (holding patterns) and kind='vertical_rate' (sharp climbs/descents).
-- Populated by a Trigger.dev task outside this package.
CREATE TABLE IF NOT EXISTS flight_events (
    icao24 LowCardinality(String),
    callsign String,
    kind LowCardinality(String),
    started_at DateTime,
    ended_at DateTime,
    magnitude Float32,
    lon Float64,
    lat Float64,
    alt_m Nullable(Float32),
    points UInt32,
    event_id String MATERIALIZED lower(hex(cityHash64(kind, icao24, toUnixTimestamp(started_at))))
)
ENGINE = MergeTree
ORDER BY (kind, started_at, icao24)
