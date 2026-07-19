-- JOBS-05: OpenSky's optional telemetry (altitudes, velocity, heading,
-- vertical_rate) can be absent; absence != 0 (0 m is a real altitude).
-- Nullable is justified here: absence and zero are semantically different
-- states for the Livemap. lon/lat/ts/icao24 stay NOT NULL (a vector without
-- a position is discarded; sort keys cannot be Nullable).
-- Note: rows inserted before this migration hold 0 where null may have been
-- intended — a documented historical ambiguity, not rewritten.
ALTER TABLE states
    MODIFY COLUMN baro_altitude Nullable(Float32),
    MODIFY COLUMN geo_altitude Nullable(Float32),
    MODIFY COLUMN velocity Nullable(Float32),
    MODIFY COLUMN heading Nullable(Float32),
    MODIFY COLUMN vertical_rate Nullable(Float32)
