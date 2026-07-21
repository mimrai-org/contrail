-- Slim per-flight replay table derived from `flights` (STD-04): everything
-- the FlightSwarm animation needs to move one dot across the map, and
-- nothing else. Reading a whole day from `flights` is a 66M-row scan
-- (~7 s); ordered by day here it is a contiguous ~80K-row read.
--
-- t0/t1 are seconds relative to the flight's `day` at 00:00 UTC. t0 is
-- OFTEN NEGATIVE: flightlist's `day` is the arrival date, so a red-eye that
-- took off the previous evening starts below zero — the replay clock starts
-- at midnight with those flights already airborne, as reality did.
--
-- Coordinates are Float32 rounded to 2 decimals (~1 km): dot-on-a-map
-- precision, half the bytes. Rows that cannot be animated are filtered at
-- build time: unknown endpoints ((0,0) pairs, STD-08), non-positive
-- durations, and durations outside 15 min..20 h.
--
-- Rebuilt from `flights` after each seed (src/flight-tracks.ts, staging +
-- EXCHANGE), same lifecycle as route_stats.
CREATE TABLE IF NOT EXISTS flight_tracks (
    day Date,
    t0 Int32,
    t1 Int32,
    o_lon Float32,
    o_lat Float32,
    d_lon Float32,
    d_lat Float32
)
ENGINE = MergeTree
ORDER BY day
