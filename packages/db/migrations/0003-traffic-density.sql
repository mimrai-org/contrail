CREATE TABLE IF NOT EXISTS traffic_density (
    cell String,
    minute DateTime,
    state_vectors UInt64
)
ENGINE = SummingMergeTree
ORDER BY (cell, minute)
