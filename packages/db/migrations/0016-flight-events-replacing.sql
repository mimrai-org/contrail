-- Retained event history (part 2 of 2): recreate `flight_events` as a
-- ReplacingMergeTree so detected events ACCUMULATE across runs instead of being
-- replaced whole each time.
--
-- The shift: detection used to EXCHANGE a freshly built table into place, so the
-- table held exactly one interval. It now APPENDS each run's events (see
-- flight-events-build.ts, append mode), and this engine collapses the overlap.
--
-- Dedup key = ORDER BY (kind, started_at, icao24), which is precisely the Event
-- identity `event_id` hashes below. Every 2-minute detection re-scans a rolling
-- lookback, so the same Event is re-emitted many times; ReplacingMergeTree keeps
-- one row per identity.
--
-- Version = ended_at: when the same Event is seen twice, the row with the LATER
-- ended_at wins. That is deliberately the self-healing rule for trailing-edge
-- truncation — an orbit still unfolding at the scan's leading edge is first
-- recorded short (ended_at = last point seen) and later, once complete,
-- re-recorded with its true, later ended_at. The complete measurement replaces
-- the truncated one; started_at (hence the identity) is unchanged throughout.
--
-- Everything else is migration 0010 verbatim; only the engine changed. The unit
-- and honesty notes there still hold — see 0010 for the full column rationale.
--
-- Reads that must not double-count a not-yet-merged (truncated, complete) pair
-- dedup EXPLICITLY (ORDER BY ended_at, LIMIT 1 BY the identity) rather than
-- with FINAL, which would pay a merge at read time on every query. The engine's
-- own dedup is a storage optimisation that collapses duplicates at merge time;
-- read correctness does not depend on it. See anomaly-ranking.ts,
-- flight-events-read.ts.
CREATE TABLE IF NOT EXISTS flight_events (
    icao24 LowCardinality(String),
    callsign String,
    -- orbit | vertical_rate | sharp_turn
    kind LowCardinality(String),
    started_at DateTime,
    ended_at DateTime,
    -- Normalised, comparable within `kind` only. See units in migration 0010.
    magnitude Float32,
    -- Representative point for map placement, not the whole path.
    lon Float64,
    lat Float64,
    -- Nullable because absence is not 0 m (baro_altitude is ~8% null).
    alt_m Nullable(Float32),
    -- State Vectors backing the event.
    points UInt32,
    -- Identity = (kind, icao24, started_at). Deterministic on purpose: the same
    -- real Event re-detected on a later run must hash to the same id so the
    -- engine can collapse the duplicate, and so an id the agent quoted in one
    -- turn still resolves in the next. Hex String, not raw UInt64 (clickhouse-js
    -- rounds unquoted 64-bit ints past 2^53). See 0010 for the full argument.
    event_id String MATERIALIZED lower(hex(cityHash64(kind, icao24, toUnixTimestamp(started_at))))
)
ENGINE = ReplacingMergeTree(ended_at)
ORDER BY (kind, started_at, icao24)
