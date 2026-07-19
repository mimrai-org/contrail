-- JOBS-05: la telemetría opcional de OpenSky (altitudes, velocity, heading,
-- vertical_rate) puede venir ausente; ausencia != 0 (0 m es una altitud real).
-- Nullable está justificado aquí: ausencia y cero son estados semánticamente
-- distintos para el Livemap. lon/lat/ts/icao24 siguen NOT NULL (sin posición
-- el vector se descarta; las sort keys no pueden ser Nullable).
-- Nota: las filas insertadas antes de esta migración tienen 0 donde pudo
-- haber null — ambigüedad histórica asumida, no se reescriben.
ALTER TABLE states
    MODIFY COLUMN baro_altitude Nullable(Float32),
    MODIFY COLUMN geo_altitude Nullable(Float32),
    MODIFY COLUMN velocity Nullable(Float32),
    MODIFY COLUMN heading Nullable(Float32),
    MODIFY COLUMN vertical_rate Nullable(Float32)
