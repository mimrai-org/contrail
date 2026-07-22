# A single `states` table for live and historical

Status: superseded by ADR-0004

OpenSky's Monday Snapshots and the `/states/all` response map almost 1:1 in columns. Instead of one table per source (handbook §5 proposed `live_states` for live only), all State Vectors live in a single `states` table with a `source` column (`live` | `monday`). Comparing "now vs the same Monday last year" becomes a query over one table, not a JOIN across distinct schemas.

## Considered Options

- Separate tables per source (handbook): duplicated schemas, and the live↔historical cross requires a JOIN; rejected.
- Unified table: the cost is tolerating different temporal resolutions across sources (poll every ~2 min vs snapshot every 10 s), which queries handle with bucketing.

Layer A (the COVID 2019–2022 flight dataset) is a different entity — Flights, not State Vectors — and keeps its own `flights` table (renamed from `opensky` so the name says what it is).
