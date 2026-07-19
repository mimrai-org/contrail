CREATE MATERIALIZED VIEW IF NOT EXISTS traffic_density_mv TO traffic_density AS
SELECT
    geohashEncode(lon, lat, 5) AS cell,
    toStartOfMinute(ts) AS minute,
    count() AS state_vectors
FROM states
GROUP BY cell, minute
