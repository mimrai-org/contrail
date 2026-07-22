# @repo/db

Contrail's data layer on ClickHouse Cloud: schema, migrations, seed and typed queries. Deliberately no ORM — the SQL lives visible in `migrations/` and the queries use `@clickhouse/client` with `query_params`.

## Setup

```bash
cp packages/db/.env.example packages/db/.env.local   # then fill in the values
bun run --cwd packages/db migrate        # applies pending migrations/*.sql
bun run --cwd packages/db seed:flights   # loads the COVID dataset server-side (Cloud ← Zenodo, ~66M rows)
bun run --cwd packages/db smoke          # asserts seed count, migration history and queries against Cloud
```

## Pieces

- `migrations/` — one statement per file, `NNNN-name.sql`; the runner records what was applied in `_migrations`. History is tracked by file name (contiguous, no duplicates); every migration must be idempotent because applying the DDL and recording it are two non-atomic steps.
- `scripts/seed-flights.ts` — `INSERT INTO flights_staging (...) SELECT * FROM url(...)`: ClickHouse downloads straight from Zenodo, nothing flows through your machine. The manifest is validated against the 30 expected monthly files and the staging count against 66,010,819 rows **before** an `EXCHANGE TABLES` swaps it in — `flights` is never truncated and never observable half-loaded; the previous dataset stays in `flights_staging` as a rollback copy. The seed then rebuilds `route_stats` (also available standalone as `build:route-stats`).
- `src/queries/` — typed functions using `query_params` (never interpolation of user values), with runtime bounds on `limit`/`sinceSeconds`/bbox. `queryTopRoutes` reads the `route_stats` derived table (the 66M-row aggregation runs once per seed, not per call) and excludes local flights (origin = destination) by default — they would render as zero-length arcs. `queryLivePlanes` reads `states_latest` (one row per aircraft via MV + ReplacingMergeTree, so cost is O(#aircraft) regardless of history) and picks each aircraft's latest State Vector *before* filtering `on_ground`/bbox, so a plane that just landed is not shown at its older airborne position. Given an explicit `from`/`to` it reads `states` instead — `states_latest` is collapsed on `icao24` and holds no history, so it cannot answer an interval that ended in the past.
- `src/queries/trajectory.ts` — `queryTrajectory` returns one aircraft's ordered State Vectors across an interval, the unit of replay. Reads `states` on its `(icao24, ts)` primary-key range (~50 ms round-trip for a 40-minute interval), fetches `limit + 1` rows so truncation is one extra row rather than a second `COUNT(*)`, and neither deduplicates nor smooths — the detectors compute Events on these same raw vectors, so smoothing here would drift the markers off the drawn path.
- `src/queries/flight-events.ts` — types only for the `flight_events` contract (migration 0010): the three `EVENT_KINDS`, `MAGNITUDE_UNITS` per kind, and `FlightEventRow`. `magnitude` is comparable **within a kind only** — degrees/minute for orbits, m/s for vertical rate, degrees/second for sharp turns — so it must never be rendered without its unit. `event_id` is a derived hex String rather than a UInt64: clickhouse-js leaves 64-bit integers unquoted in JSON, so a numeric id rounds past 2^53 crossing into JavaScript. Detection publishes atomically through `publishViaStaging`, the same staging + `EXCHANGE` path as `route_stats`; the id is deterministic, so it survives that swap.
- `src/queries/validate.ts` — also owns `resolveTimeWindow`, which resolves the two mutually exclusive ways to ask for time. A lookback (`sinceSeconds`) and an absolute interval (`from`/`to`) together are a `RangeError`, never a silent precedence rule: they express different intents, and quietly honouring one would make a component narrate a window it is not showing. Callers must pass `sinceSeconds` as `undefined` when omitted and apply their default *after* the call. Intervals are half-open `[from, to)` and capped at `MAX_INTERVAL_SECONDS` (24 h) so an open-ended range cannot turn into an unbounded scan.
- `src/insert.ts` — `insertStates()` for the Trigger.dev ingestion job. Optional telemetry is `Nullable` on purpose: absence is not 0. In `route_stats`, `NULL` coordinates mean "position missing in the source CSV" — a `(0,0)` pair is the `null_as_default` artifact, never an airport.

## Design notes

- `states` partitions daily (`toYYYYMMDD(ts)`) so radar-style queries prune to the current day; the partition count stays reasonable for years at MVP scale and is reassessed before deep replay accumulates.
- `traffic_density` is a `SummingMergeTree` target fed by an incremental materialized view; readers must aggregate with `sum(state_vectors)` because parts may hold partial sums until merges finish.
- The live tables are bounded: `states` and `traffic_density` carry a 30-day `TTL` (migrations 0017–0019). On `states` the daily partitioning makes expiry a whole-part drop (`ttl_only_drop_parts`); the frozen `flights` archive has no TTL on purpose. Retention never reaches `states_latest` — its MV only sees inserts.
- `flights` dictionary-encodes its GROUP BY workhorses — `origin`, `destination`, `typecode` are `LowCardinality(String)` (migration 0020), which cut the scanned bytes of those columns ~6× across 66M rows. The high-cardinality identifiers (`icao24`, `callsign`, `registration`, `number`) deliberately stay `String`.

Data: [The OpenSky Network](https://opensky-network.org) — dataset [Zenodo 5092942](https://zenodo.org/records/5092942) (non-commercial use, credit the source).
