# @repo/agent

The Contrail chat agent's server-side surface: the tools the model calls to
reason, and the system prompt it reasons with. React-free by construction.

See ADR-0006 for the design and its risks.

## What lives where

This package is deliberately not a Trigger.dev project. The `chat.agent()` task
that consumes it is `packages/jobs/src/trigger/contrail-agent.ts`, because that
is where the project's `trigger.config.ts` lives — agent and Ingestion deploy
together as one project.

```
@repo/ui      component definitions + React implementations
              → generated/spec.json          (bun run generate:spec)
@repo/agent    ├─ src/prompt.ts   spec + analyst guidance → system prompt
               └─ src/tools/      AI SDK tools over @repo/db
@repo/jobs    src/trigger/contrail-agent.ts  chat.agent({ tools })
apps/web      <Renderer> + the read API the components fetch from
```

## The invariant

**Props carry parameters, never datasets.** Tools here return aggregates the
model reasons over — counts, percentiles, a named top-5. The rows that actually
get drawn are fetched by the components themselves from `apps/web/app/api/*`.
The model never sees a coordinate.

That means `@repo/db` has two consumers: these tools (small, for reasoning) and
the web read API (large, for rendering). All SQL stays in `@repo/db`.

## "Tool" is overloaded

- **Agent tools** (this package) — server-side, called by the model to reason.
- **OpenUI `toolProvider` fetchers** (`@repo/ui`) — client-side, resolve a
  component's parameters into rows.

They share a word and nothing else.

## Prompt safety

`generatePrompt()` from `@openuidev/lang-core` hardcodes a rule telling the
model to *"generate realistic/plausible data"* when asked about data, with no
option to turn it off. For an analyst grounded in ClickHouse that is a licence
to fabricate. `src/prompt.ts` strips it and throws if it ever stops finding it,
so an OpenUI upgrade that reworded the line fails the build rather than quietly
reinstating it. `tests/prompt.test.ts` guards this.

## Environment

- `ANTHROPIC_API_KEY` — set in the Trigger.dev dashboard for the jobs project.
- `CLICKHOUSE_URL` — already required by `@repo/db`.

The model (`claude-sonnet-5`) and the analyst guidance are versioned through
`prompts.define`, so both are overridable from the Trigger.dev dashboard without
a redeploy — which matters, because a redeploy here also redeploys Ingestion.
