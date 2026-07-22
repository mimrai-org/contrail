# `states` holds live data only; Monday Snapshots dropped

Status: accepted — supersedes ADR-0002

Research into OpenSky's S3 bucket revealed that the Monday Snapshots stopped being published on 2022-06-27: as a "fresh" source they are dead, and as history they duplicated the era already covered by `flights` (Layer A, 2019–2022). We decided to drop them entirely: `states` stores only what the Ingestion (Live Poll) accumulates from today onwards — no `source` column, no snapshot loader, no conditional-TTL trap. The product's historical depth comes from `flights` (static) and the living memory Contrail itself accumulates.

## Consequences

- ADR-0002 (unified table with `source`) becomes superseded: with a single source there is nothing to unify. Reintroducing a second source would be an `ALTER TABLE ADD COLUMN source` — trivial.
- The "today vs the same Monday last year" comparison dies; the baseline becomes intra-week (today vs yesterday) and the contrast with the COVID era in `flights`.
- The replay ("the last N hours") becomes the visual that only exists thanks to the accumulated memory — the central argument for the 25% ClickHouse-usage score.
