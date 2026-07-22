# Plain SQL and `@clickhouse/client`, no ORM

Drizzle was considered: it has no native ClickHouse support — only workarounds via the MySQL-compatible port (which doesn't cover materialized views, TTL or geospatial functions) or Waddler, the Drizzle team's SQL template-tag library that does speak native ClickHouse but is a query layer, not a migrations layer. We decided: plain numbered SQL migrations (`packages/db/migrations/NNNN-*.sql`) applied by our own bun runner that records what has been applied, and hand-typed queries over the official `@clickhouse/client`.

In this hackathon the visible SQL is also a judging asset ("deep ClickHouse usage" = 25% of the score), not a cost to hide behind an ORM.

## Considered Options

- Drizzle via the MySQL port: fragile, ClickHouse features unreachable. Rejected. (ClickHouse's own blog advises against stretching OLTP ORMs — Prisma, Drizzle, SQLAlchemy — over OLAP: inverted nullability and uniqueness semantics; https://clickhouse.com/blog/moosestack-does-olap-need-an-orm)
- MooseStack (Moose OLAP, Fiveonefour): the real OLAP-first alternative — typed TS schemas with ClickHouse annotations, typed `sql` template literals, diff-based migrations. Rejected for this window: it is a framework with its own dev loop, and for 2 tables + 1 MV its migration engine doesn't amortise the learning curve. A serious post-hackathon candidate.
- Waddler: possible sugar for queries later on; doesn't solve migrations. On the radar, not on the critical path.
- External migration tool (clickhouse-migrations, goose): extra dependency and conventions in the middle of the window. Rejected.
