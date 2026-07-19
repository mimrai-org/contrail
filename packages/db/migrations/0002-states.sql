CREATE TABLE IF NOT EXISTS states (
    ts DateTime,
    icao24 LowCardinality(String),
    callsign String,
    origin_country LowCardinality(String),
    lon Float64,
    lat Float64,
    baro_altitude Float32,
    geo_altitude Float32,
    velocity Float32,
    heading Float32,
    vertical_rate Float32,
    on_ground UInt8
)
ENGINE = MergeTree
PARTITION BY toYYYYMMDD(ts)
ORDER BY (icao24, ts)
