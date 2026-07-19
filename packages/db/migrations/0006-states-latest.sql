-- STD-02: `states` is ordered by (icao24, ts) for replay/trajectories, so the
-- Livemap's time-window scan has no guaranteed access path once daily
-- partitions reach millions of rows. This latest-state table keeps ONE row
-- per aircraft (ReplacingMergeTree collapses by icao24, keeping the highest
-- version ts), so the Livemap reads O(#aircraft) rows regardless of how much
-- history `states` accumulates. Readers must still deduplicate at query time
-- (ORDER BY ts DESC LIMIT 1 BY icao24) because merges are asynchronous —
-- never rely on FINAL (insert-optimize-avoid-final).
CREATE TABLE IF NOT EXISTS states_latest (
    ts DateTime,
    icao24 LowCardinality(String),
    callsign String,
    origin_country LowCardinality(String),
    lon Float64,
    lat Float64,
    baro_altitude Nullable(Float32),
    geo_altitude Nullable(Float32),
    velocity Nullable(Float32),
    heading Nullable(Float32),
    vertical_rate Nullable(Float32),
    on_ground UInt8
)
ENGINE = ReplacingMergeTree(ts)
ORDER BY icao24
