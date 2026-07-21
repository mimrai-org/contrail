# ADR-0007: Streamdown for assistant prose, constrained inside cards

- **Status**: accepted
- **Date**: 2026-07-20
- **Relates to**: [ADR-0006](./0006-openui-generative-ui-for-the-agent.md), which
  makes the OpenUI component library the agent's visual grammar.

## Context

Assistant text was rendered as a plain JSX text child — `{text}` inside a
`<BubbleContent>`. There was no markdown pipeline anywhere in the repo: no
`react-markdown`, no `remark-*`/`rehype-*`, no `@tailwindcss/typography`. A
`prose` class would have been a no-op.

Models emit markdown whether or not anything renders it. So `**bold**`, `-`
lists, and `[links](…)` reached the user as literal punctuation. That is a
straightforward defect.

The complication is ADR-0006. It states that Contrail "answers questions about
air traffic with an interactive visual rather than a wall of text," and makes
`@repo/ui/src/openui/library.ts` the closed set of things the agent can draw.
Markdown gives the model a **second expressive channel** — and one where a wall
of text is now well-formatted, and therefore more tempting to produce. Headings
and tables are the specific constructs that let a model rebuild a flight card
out of prose. Rendering them well is rendering the wrong thing well.

## Decision

**Use Streamdown, and let the surface decide how much markdown is allowed.**

### Streamdown over react-markdown

Text arrives token by token, so markdown blocks are unterminated for most of
their lifetime — `**bo` before `**bold**`. Streamdown preprocesses with `remend`
to close open blocks while they stream, so partial syntax never flashes as
literal characters. That is the entire reason to prefer it: the AI SDK cookbook's
`react-markdown` + memoization recipe leaves this problem to the caller.

It is also prestyled (no `@tailwindcss/typography`), memoized per block, and
sanitised by default. It is what Vercel's own AI Elements uses underneath.

### Not AI Elements

`MessageResponse` is a thin `ComponentProps<typeof Streamdown>` wrapper, but
installing it pulls a second `Message`/`MessageContent` system plus
`button`/`button-group`/`tooltip` — duplicating primitives `packages/ui` already
owns and `chat.tsx` already imports. We take the dependency it wraps instead.

### Core only, no plugins

Streamdown v2 makes `code` (shiki), `math` (katex), `mermaid` and `cjk` separate
opt-in packages. A flight analyst emits prose, lists and links — not TypeScript
or LaTeX. Tagged fences still render as readable monochrome `<pre>`.

### Two surfaces, two policies

`packages/ui/src/components/markdown.tsx` exports both, so the policy lives in
one file rather than at each call site:

- **`<Markdown>`** — full markdown. Used for standalone assistant prose
  (`apps/web/components/chat.tsx`), where the reply *is* the text.
- **`<CardMarkdown>`** — refuses `h1`–`h6` and all table elements via
  `disallowedElements`, with `unwrapDisallowed` so the text survives and only the
  wrapper is dropped. Used by `TextContent`
  (`packages/ui/src/openui/components/text-content.tsx`), the prose *inside* a
  card. Emphasis, links, code and short lists remain — they support a visual;
  headings and tables compete with one.

`TextContent` applies this to its `body` variant only. `heading` and `caption`
are single-line labels whose entire purpose is a fixed type treatment, so they
keep the plain `<p>`. The `body` branch renders a `<div>`, not a `<p>`, because
markdown emits block elements and block-inside-`<p>` is a hydration mismatch.

### Configuration

- `linkSafety` is **disabled**. It ships on by default and interposes a
  confirmation modal on every link click — friction without a matching threat,
  for a handful of agent-authored links. `rehype-sanitize` is a separate default
  and stays on, so XSS is still blocked.
- `rehypePlugins` is **not** passed. The prop replaces rather than merges, so
  overriding it risks silently dropping `defaultRehypePlugins.sanitize`.
- User messages stay literal. The user typed plain text; rendering their
  asterisks as bold is surprising and widens the sanitisation surface for
  nothing.

## Consequences

### Good

- Markdown renders, streaming included, with no incomplete-block flicker.
- The card/standalone distinction is enforced by the type system rather than by
  prompt discipline. A model that emits a heading inside a card gets a plain
  line, not a rebuilt card.
- ~21.6 KB gzipped, one line changed at each call site.

### Bad / risky

- **`streamdown@2.5.0` still declares `mermaid ^11.12.2` as a hard runtime
  dependency**, contradicting its own plugin docs — roughly 80 MB in
  `node_modules`. Install size only; the shipped chunk contains no mermaid
  import (verified by unpacking `dist/`). Upstream
  [vercel/streamdown#501](https://github.com/vercel/streamdown/issues/501).
- **Tailwind must scan Streamdown's dist.** Bun does not hoist workspace deps
  here, so the `@source` in `packages/ui/src/styles/globals.css` resolves to
  `../../node_modules/…`, *not* the repo root path the docs show. If the package
  is ever hoisted or moved, markdown silently loses all styling — the classes
  are simply never emitted.
- **Harden defaults are fully permissive** (`allowedLinkPrefixes: ['*']`,
  `allowDataImages: true`). Acceptable while links are agent-authored and there
  is no sensitive origin to protect. Revisit if flight data ever carries
  attacker-controlled text into a link — that is a prompt-injection path.
- **The second-channel risk is mitigated, not eliminated.** Standalone prose is
  still unconstrained, so the model can answer in a formatted wall of text
  instead of drawing. Worth watching once there is real traffic; the lever, if
  needed, is prompt guidance or extending the `CardMarkdown` policy outward.
- Streamdown is pre-1.0-adjacent and moving: the `response` registry component
  was removed and folded into `message` between releases, and its own docs are
  internally stale about which plugins are bundled.

### Untouched

`split-response.ts` still routes **untagged** ``` fences to `<Renderer>` as
openui-lang (`info === ""` counts as lang), so plain fenced blocks never reach
markdown at all. Only tagged fences (```` ```json ````) are pushed back into
prose. That predates this decision and is unchanged by it.

## Alternatives considered

- **`react-markdown` + `remark-gfm` + hand-rolled memoization**, per the AI SDK
  cookbook. Rejected: it hands us the streaming incomplete-block problem that
  Streamdown already solves, plus a typography and sanitisation story to own.
- **AI Elements `MessageResponse`**. Rejected: duplicates `packages/ui`'s message
  primitives to obtain a wrapper around a dependency we can take directly.
- **Inline-only markdown everywhere**, stripping all block elements. Rejected:
  Streamdown has no first-class inline mode, so it means a hand-maintained
  component override map. `disallowedElements` expresses the same intent
  declaratively and only where it is actually needed.
