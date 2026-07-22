# Postgres + Drizzle for Conversations (chat OLTP)

Conversations (transcript, title, Visitor ownership — see CONTEXT.md § Conversations) need a store of their own: Trigger.dev keeps an internal transcript snapshot to rebuild model context across runs, but exposes no API to read it, and `session.out` is trimmed to ~1 turn — so the sidebar/history UI cannot be served from Trigger. We decided: **ClickHouse Cloud managed Postgres, accessed through Drizzle**, in a new `packages/chat-store` package, following the SDK's canonical write-through pattern (`onTurnStart` / `onTurnComplete`).

This deliberately narrows ADR-0003 ("plain SQL, no ORM") to its actual subject: ClickHouse. Every argument there is OLAP-specific — no native ClickHouse support in Drizzle, inverted nullability/uniqueness semantics — and the blog post it cites explicitly endorses OLTP ORMs for OLTP workloads. Chat rows are exactly that. The split is also the point: hand-written SQL where ClickHouse depth is a judging asset, an ORM where Postgres is plumbing — and the OLTP+OLAP pairing targets the hackathon's integration bonus.

## Considered Options

- Plain SQL + our own migration runner (extend the ADR-0003 approach to Postgres): consistent, but costs setup time in the last day of the window for zero judging value.
- Trigger.dev as the store: impossible — the transcript snapshot is internal, `sessions.retrieve` returns metadata only.
- localStorage-only persistence: no SSR history load, no cross-device, weakens "would it work in production?", and forfeits the OLTP+OLAP bonus.
