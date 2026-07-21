# ADR-0006: OpenUI as the agent's visual grammar

- **Status**: accepted
- **Date**: 2026-07-19
- **Supersedes**: the Artifact-as-discriminated-union model implied by the
  original `CONTEXT.md` entries for Artifact, Routemap, Livemap and Arc.

## Context

Contrail answers questions about air traffic with an interactive visual rather
than a wall of text. Something has to carry "what to draw" from the agent to the
browser.

The obvious model — and the one `CONTEXT.md` originally described — was an
**Artifact**: a Zod discriminated union returned from a tool, which the frontend
narrows on and renders. The Trigger.dev ClickHouse chat agent example takes a
neighbouring approach, with a `renderVisualization` tool accepting a json-render
spec from a component catalog.

We chose [OpenUI](https://www.openui.com/) (`@openuidev/*`, by Thesys) instead.
Its model is different in a way that invalidates the Artifact framing: the LLM
emits **OpenUI Lang** — a line-oriented DSL — as its ordinary assistant text,
and a client-side `<Renderer>` re-parses that text on every chunk against a
component library. There is no artifact value and no tool call in the path.

## Decision

**The OpenUI component library is the artifact grammar.** There is no Artifact
union. `@repo/ui/src/openui/library.ts` is the complete, closed set of things
the agent can draw.

Concretely:

- **`@repo/ui`** owns the component definitions (`defineComponent`, Zod v4 prop
  schemas, descriptions) *and* their React implementations. It emits
  `generated/spec.json` via `bun run generate:spec`, exported as
  `@repo/ui/openui-spec`.
- **`@repo/agent`** is server-side and React-free. It consumes that JSON with
  `generatePrompt()` from `@openuidev/lang-core` (zero runtime deps, no React
  peer) and wraps it in analyst guidance via `prompts.define`. It also owns the
  agent's AI SDK tools.
- **`packages/jobs/src/trigger/contrail-agent.ts`** composes the two into a
  `chat.agent()`. It lives in `jobs` because that is where the Trigger.dev
  project's `trigger.config.ts` lives — one project, one deploy.
- **`apps/web`** renders. It splits the assistant text into prose and lang
  (`lib/split-response.ts`), mounts `<Renderer>` only when there is lang, and
  exposes read endpoints under `app/api/`.

### The invariant: props carry parameters, never datasets

Every OpenUI prop value is a token the model literally types. A 300-arc Routemap
would cost ~15–20k tokens; a 5,000-plane Livemap is not expressible at all.

So **components take the parameters of a query — bbox, time window, limit,
source name — and fetch their own rows** from `apps/web/app/api/*`. The model
never sees a coordinate.

This gives `@repo/db` two distinct consumers:

- **agent tools** (`summarizeAirspace`, `summarizeRoutes`) call it for small
  aggregates the model reasons over;
- **web route handlers** call it for the full payloads components render.

All SQL stays in `packages/db/src/queries/`. The model never writes SQL.

### Naming: "tool" means two things

OpenUI `toolProvider` fetchers are client-side and resolve a component's
parameters into rows. AI SDK tools are server-side functions the model calls to
reason. They share a word and nothing else. Always qualify which is meant.

## Consequences

### Good

- The component catalog is the single source of truth: it generates the prompt,
  types the props, and renders the output. Prompt and renderer cannot drift.
- Adding a visual is one `defineComponent` call plus a React component. No tool,
  no union member, no renderer switch.
- Token cost is flat in dataset size.
- Selection flows back for free: `useTriggerAction` inside a component turns a
  click into a chat turn, which is what makes this an investigator rather than a
  chatbot.

### Bad / risky

- **OpenUI × Trigger.dev is undocumented.** Neither project mentions the other.
  It works because OpenUI Lang rides the plain text stream, but we are the first
  integration we know of. Validated end to end only as far as prompt generation
  and typechecking — see "Still unproven" below.
- **OpenUI is pre-1.0 with misaligned versions** (`lang-core@0.2.9`,
  `react-lang@0.2.8`) and **no published releases or changelog**. Versions are
  pinned exactly; upgrades mean reading diffs.
- **`generatePrompt()` hardcodes `- When asked about data, generate
  realistic/plausible data`** with no flag to disable it. For a data-grounded
  analyst that is a licence to fabricate flight data. `@repo/agent/src/prompt.ts`
  strips the line and **throws if it ever stops finding it**, so an upgrade that
  reworded it fails the build instead of silently reinstating it
  (`tests/prompt.test.ts`).
- **The stock preamble contradicts `inlineMode`** — it opens with "Your ENTIRE
  response must be valid openui-lang code" while the inline-mode section says to
  answer questions in plain text. We override the preamble.
- **`lang-core`'s fence stripping returns input as-is when no fences are
  found**, so prose would be parsed as openui-lang. Under `inlineMode` prose-only
  replies are the *common* case, so `apps/web/lib/split-response.ts` does the
  splitting and only mounts `<Renderer>` when lang is present.
- `@repo/ui`'s React dependency closure enters the graph `trigger deploy`
  resolves, via the `spec.json` import. Unmeasured.

### Still unproven

Nothing here has run against a live Trigger.dev environment or a real model. The
prompt generates, everything typechecks, and the splitter is unit-tested — but
the actual stream from `chat.agent` into `<Renderer>` has not been exercised.
That is the first thing to validate.

## Alternatives considered

- **Artifact as a Zod discriminated union returned from tools**, narrowed on
  `artifact.kind` in the frontend, with `toModelOutput` trimming what the model
  sees. Coherent and fully within documented Trigger.dev surface. Rejected in
  favour of OpenUI's streaming, token-efficient composition — the model picks
  and combines components rather than choosing one of N fixed shapes.
- **Trigger `data-*` parts carrying render payloads**, with the component prop
  as a part id. Would keep data server-side and persist it in message history,
  but bolts a Trigger-specific mechanism onto OpenUI with no precedent.
- **json-render + `@json-render/shadcn`**, as in the Trigger.dev ClickHouse
  example. Rejected: OpenUI claims ~67% fewer tokens for equivalent output, and
  `docs/reference/creative-gpt-sol-idea.md` warns that following that example
  closely reads as a clone of it.
