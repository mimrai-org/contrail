import type { Metadata } from "next";
import Link from "next/link";
import { ArrowUpRight } from "lucide-react";

import { Badge } from "@repo/ui/components/badge";
import { buttonVariants } from "@repo/ui/components/button";
import { ButtonGroup } from "@repo/ui/components/button-group";
import {
  Item,
  ItemContent,
  ItemDescription,
  ItemGroup,
  ItemTitle,
} from "@repo/ui/components/item";
import { Kbd, KbdGroup } from "@repo/ui/components/kbd";
import { Separator } from "@repo/ui/components/separator";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@repo/ui/components/table";

export const metadata: Metadata = {
  title: "Docs — contrail",
  description:
    "How Contrail works: architecture, data ingestion, the agent's closed component vocabulary, and the design rules behind it.",
};

/** Numbered section heading in the opening's HUD language. */
function SectionTitle({ index, children }: { index: string; children: string }) {
  return (
    <h2 className="flex items-baseline gap-4 pt-14">
      <span className="font-mono text-xs font-medium tracking-[0.3em] text-amber-200/80 uppercase">
        {index}
      </span>
      <span className="text-2xl font-semibold text-neutral-100">{children}</span>
    </h2>
  );
}

const DERIVED_TABLES = [
  ["route_stats", "~1.6M", "All-time Routemap, top-routes"],
  ["route_stats_monthly", "~5.5M", "Routemap timeline, dead routes, COVID tools"],
  ["flight_counts_daily", "~900", "TrendChart, summarizeCovidImpact"],
  ["airline_stats_monthly", "~80K", "AirlineTrends, summarizeAirlines"],
  ["flight_tracks", "~64M", "FlightSwarm day-ordered replay reads"],
] as const;

const VOCABULARY = [
  ["Livemap", "Live radar: current State Vectors over CONUS; clicking a plane becomes a chat turn."],
  ["Routemap", "The historical route network as volume-weighted arcs; month snapshots one month, timeline animates all 30."],
  ["TrendChart", "Flight volume over time — the COVID collapse curve, with dated event markers."],
  ["AirlineTrends", "Monthly volume per airline; indexed mode normalises each to its 2019 level."],
  ["FlightSwarm", "One or two real days replayed as moving dots on a shared clock."],
  ["Trajectory", "One aircraft's flown path with its altitude profile and detected events."],
  ["Table", "Rows from a named source: top-routes, dead-routes, flights-timeline…"],
  ["StatStrip", "Pre-formatted headline KPIs."],
  ["Stack / TextContent", "Layout and in-layout prose."],
] as const;

const SHADCN_USAGE = [
  ["InputGroup", "The chat composer — in the landing's final keyframe and in the chat itself."],
  ["Spinner", "The “Checking the sky…” pending state while the agent's first token lands."],
  ["Item", "The component vocabulary and this very list — every entry on this page."],
  ["ButtonGroup", "The navigation cluster at the top of this page."],
  ["Kbd", "The composer's keyboard contract, documented below."],
  ["Empty & Field", "Shipped in @repo/ui, standing by for the next surfaces."],
] as const;

export default function DocsPage() {
  return (
    <main className="dark min-h-svh bg-black text-foreground">
      <div className="mx-auto w-full max-w-3xl px-6 pt-14 pb-24">
        <div className="flex items-center justify-between gap-4">
          <span className="font-mono text-[11px] font-medium tracking-[0.3em] text-neutral-400 uppercase">
            contrail — technical notes
          </span>
          <ButtonGroup>
            <Link
              href="/"
              className={buttonVariants({ variant: "outline", size: "sm" })}
            >
              Chat
            </Link>
            <Link
              href="/playground"
              className={buttonVariants({ variant: "outline", size: "sm" })}
            >
              Playground
            </Link>
            <a
              href="https://github.com/mimrai-org/contrail"
              target="_blank"
              rel="noreferrer"
              className={buttonVariants({ variant: "outline", size: "sm" })}
            >
              GitHub
              <ArrowUpRight className="size-3.5" />
            </a>
          </ButtonGroup>
        </div>

        <h1
          style={{ fontFamily: "var(--font-pixel), var(--font-geist-mono), monospace" }}
          className="mt-10 text-5xl leading-none text-neutral-100 uppercase sm:text-7xl"
        >
          Docs
        </h1>
        <p className="mt-5 max-w-xl text-lg text-neutral-300">
          Geospatial air-traffic chat agent: you ask in natural language and the
          answer is an interactive visual — not a wall of text. Built for the
          ClickHouse × Trigger.dev hackathon 2026.
        </p>

        <SectionTitle index="01">Overview</SectionTitle>
        <p className="mt-4 leading-relaxed text-neutral-400">
          The OpenSky API is a snapshot with no memory. Contrail is the queryable
          memory: a ClickHouse-backed record of what flew, where, and when —
          including the most dramatic 30 months in aviation history, the
          COVID-19 collapse. A Trigger.dev chat agent turns questions into
          interactive components: a live radar, an animated route network, a
          replay of a real day.
        </p>
        <blockquote className="mt-6 border-l-2 border-amber-200/50 pl-5">
          <p className="font-medium text-neutral-200">Parameters, not datasets.</p>
          <p className="mt-1 leading-relaxed text-neutral-400">
            The rule that governs everything: the model emits the{" "}
            <em>parameters</em> of a query — a bounding box, a date, a limit —
            never rows. Components fetch their own rows from the read API. A
            60,000-flight replay costs the model about thirty tokens, and it can
            never hallucinate a coordinate because data never travels through it.
          </p>
        </blockquote>

        <SectionTitle index="02">Architecture</SectionTitle>
        <pre className="mt-4 overflow-x-auto rounded-lg bg-neutral-950 p-5 font-mono text-xs leading-relaxed text-neutral-300">
{`you ──chat──▶ apps/web (Next.js 16)
                │ Trigger.dev React transport
                ▼
              contrail-agent (chat.agent, packages/jobs)
                │  system prompt + component spec   packages/agent
                │  tools → @repo/db → ClickHouse    (aggregates only)
                │  lifecycle hooks → @repo/chat-store → Postgres (transcripts)
                ▼
              answer streams as prose + OpenUI Lang
                ▼
              apps/web renders Components (@repo/ui)
                │ each Component fetches its own rows
                ▼
              apps/web/app/api/* → @repo/db → ClickHouse`}
        </pre>
        <p className="mt-4 leading-relaxed text-neutral-400">
          The agent runs as a durable Trigger.dev <code className="text-neutral-200">chat.agent</code>{" "}
          task; the browser talks to it through the Trigger React transport with
          per-chat access tokens minted by a server action. Answers stream as
          ordinary prose plus <strong className="text-neutral-200">OpenUI Lang</strong> — a
          line-oriented DSL riding the text stream inside a fenced block
          (<code className="text-neutral-200">root = Livemap(&quot;Traffic over Florida&quot;, [24, 31, -88, -80])</code>),
          rendered client-side against a closed component library.
        </p>

        <SectionTitle index="03">Data &amp; ingestion</SectionTitle>
        <div className="mt-4 space-y-4 leading-relaxed text-neutral-400">
          <p>
            <Badge variant="outline" className="mr-2 align-middle">live</Badge>
            A Trigger.dev task polls the OpenSky REST API every 60 seconds and
            ingests every aircraft aloft over the continental US into
            ClickHouse: <code className="text-neutral-200">states</code> (append-only history,
            ordered for trajectory reads),{" "}
            <code className="text-neutral-200">states_latest</code> (materialized latest position
            per aircraft) and <code className="text-neutral-200">traffic_density</code>{" "}
            (materialized geohash-5 × minute counts). A watchdog task monitors
            the poll, and credential rotation across accounts rides out the
            OpenSky daily quota.
          </p>
          <p>
            <Badge variant="outline" className="mr-2 align-middle">historical</Badge>
            The deep record is the OpenSky flightlist: 66,010,819 flights
            worldwide, 2019-01 through 2021-06 — a window that brackets COVID-19.
            Seeded 100% server-side: ClickHouse Cloud downloads 30 monthly CSVs
            straight from Zenodo with the <code className="text-neutral-200">url()</code> table
            function into a staging table, verifies the expected row count, and
            publishes atomically with{" "}
            <code className="text-neutral-200">EXCHANGE TABLES</code> — readers never see a
            half-loaded dataset.
          </p>
          <p>
            <code className="text-neutral-200">flights</code> is 66M rows deep and static after
            the seed, so no request-time query ever aggregates it. Every read
            path goes through a derived table, rebuilt with the same staging +
            exchange publish:
          </p>
        </div>
        <Table className="mt-4">
          <TableHeader>
            <TableRow>
              <TableHead>Derived table</TableHead>
              <TableHead>Rows</TableHead>
              <TableHead>Feeds</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {DERIVED_TABLES.map(([name, rows, feeds]) => (
              <TableRow key={name}>
                <TableCell className="font-mono text-xs">{name}</TableCell>
                <TableCell className="text-neutral-400">{rows}</TableCell>
                <TableCell className="text-neutral-400">{feeds}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>

        <SectionTitle index="04">The agent</SectionTitle>
        <div className="mt-4 space-y-4 leading-relaxed text-neutral-400">
          <p>
            Every number the model <em>states</em> comes from a summary tool —{" "}
            <code className="text-neutral-200">summarizeAirspace</code>,{" "}
            <code className="text-neutral-200">summarizeRoutes</code>,{" "}
            <code className="text-neutral-200">summarizeCovidImpact</code>,{" "}
            <code className="text-neutral-200">summarizeAirlines</code> — small aggregates,
            never rows. The stock OpenUI prompt rule telling models to
            &quot;generate realistic/plausible data&quot; is stripped at build
            time, and the build fails if that stripping ever stops matching.
          </p>
          <p>
            The component library is closed: the nine entries below are the
            complete set of things the agent can draw. Each is a name, a Zod
            prop schema and a React implementation declared together.
          </p>
        </div>
        <ItemGroup className="mt-4 gap-1">
          {VOCABULARY.map(([name, description]) => (
            <Item key={name} variant="muted" size="sm">
              <ItemContent>
                <ItemTitle className="font-mono text-[13px]">{name}</ItemTitle>
                <ItemDescription>{description}</ItemDescription>
              </ItemContent>
            </Item>
          ))}
        </ItemGroup>

        <SectionTitle index="05">Conversations</SectionTitle>
        <div className="mt-4 space-y-4 leading-relaxed text-neutral-400">
          <p>
            Every chat is a Conversation: it has a URL
            (<code className="text-neutral-200">/chat/[id]</code>), lives in the sidebar, and
            survives a refresh even mid-answer. Chat state is the OLTP side of
            the project — transcripts, titles and per-chat session state in{" "}
            <strong className="text-neutral-200">Postgres</strong> (ClickHouse Cloud managed,
            behind Drizzle), written from the agent&apos;s lifecycle hooks: the
            user message is durable <em>before</em> the first chunk streams, and
            the assistant reply lands with the stream&apos;s resume cursor in
            one transaction. Identity is a single anonymous httpOnly cookie —
            no accounts.
          </p>
          <p>
            Reload while the agent is answering and the transport reconnects to
            the durable Session&apos;s output stream, skipping chunks the
            browser already applied — the answer keeps streaming where it was.
            Come back a day later and a continuation run rebuilds the
            model&apos;s context from Trigger.dev&apos;s internal snapshot; the
            database only feeds the UI, never the model. Open the same chat in
            two tabs and the second goes read-only with live updates. Deleting
            a conversation removes its rows and closes the Session, stopping
            any in-flight generation first.
          </p>
        </div>

        <SectionTitle index="06">The opening</SectionTitle>
        <p className="mt-4 leading-relaxed text-neutral-400">
          The landing is a software-rendered ASCII scene — no WebGL, no model
          files. A hand-rolled rasteriser projects a ~700-triangle procedural
          widebody onto a character grid with a per-cell z-buffer, maps
          luminance to a glyph ramp, and draws it as text on a 2D canvas at
          60&nbsp;fps. The aircraft is draggable with inertia; scroll drives a
          one-way launch sequence that hands your first message straight to the
          agent. The title is set in Geist Pixel to match.
        </p>

        <SectionTitle index="07">Built on the new shadcn/ui set</SectionTitle>
        <p className="mt-4 leading-relaxed text-neutral-400">
          The interface leans on the components shadcn/ui shipped recently —
          not as a checklist, but where each one is the right tool:
        </p>
        <ItemGroup className="mt-4 gap-1">
          {SHADCN_USAGE.map(([name, where]) => (
            <Item key={name} variant="muted" size="sm">
              <ItemContent>
                <ItemTitle className="font-mono text-[13px]">{name}</ItemTitle>
                <ItemDescription>{where}</ItemDescription>
              </ItemContent>
            </Item>
          ))}
        </ItemGroup>
        <p className="mt-4 flex flex-wrap items-center gap-2 text-neutral-400">
          The composer&apos;s keyboard contract:
          <KbdGroup>
            <Kbd>Enter</Kbd>
            <span className="text-neutral-500">sends</span>
            <Kbd>Shift</Kbd>
            <span className="text-neutral-600">+</span>
            <Kbd>Enter</Kbd>
            <span className="text-neutral-500">breaks the line</span>
          </KbdGroup>
        </p>

        <SectionTitle index="08">Honesty notes</SectionTitle>
        <ul className="mt-4 list-disc space-y-2 pl-5 leading-relaxed text-neutral-400">
          <li>
            FlightSwarm dots are <strong className="text-neutral-200">interpolated</strong>{" "}
            origin→destination on the real flight&apos;s schedule — labelled as
            such, never presented as radar tracks.
          </li>
          <li>
            The flightlist&apos;s <code className="text-neutral-200">day</code> is the arrival
            date, so a day&apos;s replay includes red-eyes already airborne at
            00:00 — as in reality.
          </li>
          <li>
            2019-09-22 is an upstream ingestion gap (3,299 flights), so
            &quot;quietest day&quot; tools are scoped to 2020 and can never quote
            it.
          </li>
          <li>
            Airline means the three-letter ICAO callsign prefix — 73% of
            flights; general aviation is excluded from airline comparisons.
          </li>
          <li>
            Live coverage is CONUS only; the historical record is worldwide. No
            commercial data (schedules, delays, passengers) exists in either —
            and the agent says so rather than guess.
          </li>
        </ul>

        <Separator className="mt-14" />
        <footer className="mt-6 space-y-2 text-sm text-neutral-500">
          <p>
            Historical data: Xavier Olive, Martin Strohmeier, Jannis Lübbe.{" "}
            <em>Crowdsourced air traffic data from The OpenSky Network
            2019–2021.</em>{" "}
            <a
              href="https://doi.org/10.5281/zenodo.5092942"
              target="_blank"
              rel="noreferrer"
              className="text-neutral-300 underline underline-offset-4 hover:text-neutral-100"
            >
              doi:10.5281/zenodo.5092942
            </a>
          </p>
          <p className="font-mono text-[11px] font-medium tracking-[0.3em] uppercase">
            contrail — clickhouse × trigger.dev hackathon 2026
          </p>
        </footer>
      </div>
    </main>
  );
}
