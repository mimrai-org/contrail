# No separate API app (Hono)

The original handbook planned an `apps/api` in Hono for auth, task triggering and "Head Start". We decided not to create it: the Next route handlers in `apps/web` cover the server role, and `packages/db` is consumed only by `packages/jobs` (plus the load scripts). With a 4.5-day hackathon window, one less deploy and one less workspace outweigh whatever latency Head Start might save.

## Consequences

- The dependency graph becomes: `jobs → db + schema`; `web → schema` (and triggers the agent via a route handler). Nobody else touches ClickHouse.
- If time-to-first-chunk hurts, Hono can be reintroduced later without touching the agent or the data layer (the server role is isolated in route handlers).
