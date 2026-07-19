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
- `src/queries/` — typed functions using `query_params` (never interpolation of user values), with runtime bounds on `limit`/`sinceSeconds`/bbox. `queryTopRoutes` reads the `route_stats` derived table (the 66M-row aggregation runs once per seed, not per call) and excludes local flights (origin = destination) by default — they would render as zero-length arcs. `queryLivePlanes` reads `states_latest` (one row per aircraft via MV + ReplacingMergeTree, so cost is O(#aircraft) regardless of history) and picks each aircraft's latest State Vector *before* filtering `on_ground`/bbox, so a plane that just landed is not shown at its older airborne position.
- `src/insert.ts` — `insertStates()` for the Trigger.dev ingestion job. Optional telemetry is `Nullable` on purpose: absence is not 0. In `route_stats`, `NULL` coordinates mean "position missing in the source CSV" — a `(0,0)` pair is the `null_as_default` artifact, never an airport.

## Design notes

- `states` partitions daily (`toYYYYMMDD(ts)`) so radar-style queries prune to the current day; the partition count stays reasonable for years at MVP scale and is reassessed before deep replay accumulates.
- `traffic_density` is a `SummingMergeTree` target fed by an incremental materialized view; readers must aggregate with `sum(state_vectors)` because parts may hold partial sums until merges finish.

Data: [The OpenSky Network](https://opensky-network.org) — dataset [Zenodo 5092942](https://zenodo.org/records/5092942) (non-commercial use, credit the source).
