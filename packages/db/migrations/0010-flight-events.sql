-- Spec §4: detection is precomputed, ranking is live. The expensive
-- per-trajectory window-function pass (ticket 05) writes here ahead of time;
-- ranking, percentiles and the scan badge (ticket 10) run per question, so the
-- number on screen is a true statement about a query that really ran.
--
-- An **Event** is a fact: a kinematic occurrence on one aircraft's trajectory
-- at a specific time. It is NOT an **Anomaly** — that is the ranked
-- interpretation the agent presents, computed live from these rows. Nothing
-- in this table is a claim about intent, mission or cause.
--
-- `magnitude` is normalised and comparable **within a kind only**. There is
-- deliberately no cross-kind score: that is a modelling decision we have not
-- made and do not need, because ranking happens within a kind and the agent
-- picks the kind. The units per kind, which is what makes the number
-- interpretable at all:
--
--   kind = 'orbit'          magnitude = degrees of turn per MINUTE.
--                           Per-minute, not cumulative degrees — cumulative
--                           lets a five-hour orbiter win on endurance alone
--                           (verified: aae9af/N802E accumulated 43,501°, i.e.
--                           120 circles, at 290 m). Detector precondition:
--                           baro_altitude > 2500 m and a 10–90 min duration
--                           band, because below that floor the population is
--                           rotorcraft and flight-school circuits, and beyond
--                           90 min it is an aircraft doing its job.
--
--   kind = 'vertical_rate'  magnitude = sustained metres per SECOND, signed
--                           (negative = descent), cross-checked against the
--                           baro_altitude lag.
--
--   kind = 'sharp_turn'     magnitude = degrees per SECOND.
--
-- ORDER BY (kind, started_at, icao24) is the ranking query's access path:
-- "events of this kind in this interval". Not partitioned — the whole Window
-- yields a few hundred events, so a partition per day would be all overhead.
CREATE TABLE IF NOT EXISTS flight_events (
    icao24 LowCardinality(String),
    callsign String,
    -- orbit | vertical_rate | sharp_turn
    kind LowCardinality(String),
    started_at DateTime,
    ended_at DateTime,
    -- Normalised, comparable within `kind` only. See the units above.
    magnitude Float32,
    -- Representative point for map placement, not the whole path. The path
    -- itself is read from `states` by /api/trajectory — an Event references a
    -- Trajectory, it does not duplicate one.
    lon Float64,
    lat Float64,
    -- Nullable because absence is not 0 m: baro_altitude is ~8% null in the
    -- Window (migration 0005), and 0 m is a real altitude.
    alt_m Nullable(Float32),
    -- State Vectors backing the event, so a reader can tell a 4-point
    -- artifact from a 90-point sustained behaviour.
    points UInt32,
    -- Derived, not supplied: detection (ticket 06) inserts only the columns
    -- above. A detector emits at most one event of a given kind for a given
    -- aircraft starting at a given second, so this tuple identifies an Event.
    -- Deterministic on purpose — the rebuild EXCHANGEs a whole new table, and
    -- an id the agent quoted in one turn must still resolve in the next.
    -- Backs explainAnomaly(eventId) in ticket 09.
    --
    -- Hex String, NOT the raw UInt64. clickhouse-js leaves 64-bit integers
    -- unquoted in JSON, so a UInt64 id crosses into JavaScript as a Number and
    -- silently rounds past 2^53 (measured: cityHash64 values came back with
    -- trailing zeros). An id that does not survive the round trip is worse
    -- than no id — it fails at lookup time, one ticket later.
    event_id String MATERIALIZED lower(hex(cityHash64(kind, icao24, toUnixTimestamp(started_at))))
)
ENGINE = MergeTree
ORDER BY (kind, started_at, icao24)
