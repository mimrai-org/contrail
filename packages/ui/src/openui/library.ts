import { createLibrary, defineComponent } from "@openuidev/react-lang";
import { z } from "zod";

import { AirlineTrends } from "@repo/ui/openui/components/airline-trends";
import {
  AnomalyCards,
  ANOMALY_KINDS,
} from "@repo/ui/openui/components/anomaly-cards";
import { DataTable } from "@repo/ui/openui/components/data-table";
import { FlightSwarm } from "@repo/ui/openui/components/flight-swarm";
import { Livemap } from "@repo/ui/openui/components/livemap";
import { Routemap } from "@repo/ui/openui/components/routemap";
import { ScanBadge } from "@repo/ui/openui/components/scan-badge";
import { Stack } from "@repo/ui/openui/components/stack";
import { StatStrip } from "@repo/ui/openui/components/stat-strip";
import { TextContent } from "@repo/ui/openui/components/text-content";
import { TrafficDensity } from "@repo/ui/openui/components/traffic-density";
import {
  Trajectory,
  TRAJECTORY_EVENT_KINDS,
} from "@repo/ui/openui/components/trajectory";
import { TrendChart } from "@repo/ui/openui/components/trend-chart";
import { TABLE_SOURCE_NAMES } from "@repo/ui/openui/sources";

/**
 * Contrail's visual vocabulary — the complete set of things the agent is able
 * to draw.
 *
 * The one rule that governs every schema here: **props carry parameters, never
 * datasets**. Every prop value is a token the model literally types, so a
 * component that needs rows takes the *parameters of a query* (bbox, window,
 * limit) and resolves them client-side. A 5,000-plane Livemap costs the model
 * about fifteen tokens.
 *
 * Three components carry their data as props, for related reasons. StatStrip's
 * values genuinely are a handful of numbers the agent has already reasoned
 * about. ScanBadge's string must arrive *unaltered* from the query that
 * produced it — re-fetching it client-side would let it describe a different
 * query than the answer it sits under, which is the one thing a provenance
 * badge cannot do. AnomalyCards is the same: the cards must show exactly the
 * ranking `findAnomalies` returned, so a re-query cannot re-order them out from
 * under the percentiles the agent is narrating.
 */

const sourceEnum = z
  .enum(TABLE_SOURCE_NAMES)
  .describe("Which read endpoint supplies the rows");

export const textContent = defineComponent({
  name: "TextContent",
  description:
    "A paragraph of prose inside a composed layout. Prefer plain prose outside the code block for standalone answers; use this only when text belongs inside a Stack alongside other components.",
  props: z.object({
    text: z.string().describe("The text to display"),
    variant: z
      .enum(["body", "heading", "caption"])
      .nullish()
      .describe("Visual weight. Defaults to body."),
  }),
  component: TextContent,
});

export const stack = defineComponent({
  name: "Stack",
  description:
    "Vertical layout that stacks its children. Use as the root when an answer needs more than one component.",
  props: z.object({
    children: z
      .array(z.unknown())
      .describe("References to the child statements, in display order"),
    gap: z
      .enum(["sm", "md", "lg"])
      .nullish()
      .describe("Spacing between children"),
  }),
  component: Stack,
});

export const statStrip = defineComponent({
  name: "StatStrip",
  description:
    "A row of headline numbers (KPIs). Values must be pre-formatted strings — round numbers and add units or thousands separators yourself. Use for scale and severity summaries, two to four stats at a time.",
  props: z.object({
    stats: z
      .array(
        z.object({
          label: z
            .string()
            .describe("Short uppercase label, e.g. 'Aircraft aloft'"),
          value: z
            .string()
            .describe("Pre-formatted value, e.g. '4,812' or '31,000 ft'"),
          hint: z.string().nullish().describe("Optional sub-label for context"),
        }),
      )
      .describe("The stats to display, in order"),
  }),
  component: StatStrip,
});

export const scanBadge = defineComponent({
  name: "ScanBadge",
  description:
    "Provenance line for a ranked answer: how much data the ranking query actually scanned, how long it took, and on what engine. Copy the `scanBadge` string from the tool result verbatim — never assemble, round or re-word it. Include one whenever you present a ranking or a percentile.",
  props: z.object({
    text: z
      .string()
      .describe(
        "The `scanBadge` field from the tool result, exactly as returned, e.g. '6.4M positions scanned · 111 ms · ClickHouse'.",
      ),
  }),
  component: ScanBadge,
});

export const table = defineComponent({
  name: "Table",
  description:
    "Detail rows backing an answer. You name a source and a row limit; the rows are fetched for you — never type row data yourself. Use when the user wants to see the underlying records.",
  props: z.object({
    title: z.string().describe("Caption describing what the rows show"),
    source: sourceEnum,
    limit: z
      .number()
      .int()
      .min(1)
      .max(100)
      .describe("How many rows to show. Keep at or below 25 unless asked."),
    columns: z
      .array(z.string())
      .nullish()
      .describe("Column names to show, in order. Omit to show all columns."),
  }),
  component: DataTable,
});

export const livemap = defineComponent({
  name: "Livemap",
  description:
    "Live radar. Shows every aircraft currently aloft as a heading-oriented symbol, and lets the user click one to ask about it. Use for any question about what is flying right now, or about traffic over a place.",
  props: z.object({
    title: z.string().describe("Short caption, e.g. 'Traffic over Florida'"),
    bbox: z
      .array(z.number())
      .length(4)
      .nullish()
      .describe(
        "Region as [latMin, latMax, lonMin, lonMax] in degrees. Omit for all of the continental US.",
      ),
    sinceSeconds: z
      .number()
      .int()
      .min(45)
      .max(3600)
      .nullish()
      .describe(
        "Lookback from now, in seconds. Defaults to 90 s, one ingestion poll. Cannot be combined with from/to.",
      ),
    from: z
      .string()
      .nullish()
      .describe(
        "Absolute start as an ISO 8601 UTC timestamp, e.g. '2026-07-20T13:00:00Z'. Give with `to` to show a past interval instead of live traffic. Cannot be combined with sinceSeconds.",
      ),
    to: z
      .string()
      .nullish()
      .describe("Absolute end as an ISO 8601 UTC timestamp. Give with `from`."),
    highlight: z
      .string()
      .nullish()
      .describe("Callsign or icao24 to pick out from the rest of the traffic."),
  }),
  component: Livemap,
});

export const trafficDensity = defineComponent({
  name: "TrafficDensity",
  description:
    "Where traffic concentrates, as a heatmap of State Vector counts per ~5 km cell — hub approaches and busy corridors glow. Use for hotspot / densest-airspace / where-is-traffic-concentrated questions about the present or the live-recording era (density is only counted since live ingestion began in mid-July 2026 — for 2019–2021 questions use Routemap or TrendChart, there is no density back then). Defaults to the last 60 minutes. Pairs well in a Stack with a Livemap of the same bbox: the heatmap shows where traffic accumulates, the Livemap who is there right now.",
  props: z.object({
    title: z
      .string()
      .describe("Short caption, e.g. 'Traffic hotspots, last hour'"),
    bbox: z
      .array(z.number())
      .length(4)
      .nullish()
      .describe(
        "Region as [latMin, latMax, lonMin, lonMax] in degrees. Omit for all of the continental US.",
      ),
    sinceMinutes: z
      .number()
      .int()
      .min(1)
      .max(1440)
      .nullish()
      .describe(
        "Lookback from now, in minutes. Defaults to 60. Cannot be combined with from/to.",
      ),
    from: z
      .string()
      .nullish()
      .describe(
        "Absolute start as an ISO 8601 UTC timestamp, e.g. '2026-07-20T13:00:00Z'. Give with `to` to show a past window instead of the recent one. Cannot be combined with sinceMinutes.",
      ),
    to: z
      .string()
      .nullish()
      .describe("Absolute end as an ISO 8601 UTC timestamp. Give with `from`."),
  }),
  component: TrafficDensity,
});

export const routemap = defineComponent({
  name: "Routemap",
  description:
    "The historical route network (2019-01 to 2021-06) drawn as origin-to-destination arcs, weighted by how many flights each carries. Use for questions about which routes exist or which are busiest — not for live traffic. Set timeline for an animated month-by-month slider (THE way to show COVID reshaping the network), or month for a single month's snapshot; two month snapshots in a Stack make a before/after comparison.",
  props: z.object({
    title: z.string().describe("Short caption, e.g. 'Busiest US corridors'"),
    timeline: z
      .boolean()
      .nullish()
      .describe(
        "Show a month slider with autoplay, animating the network from 2019-01 to 2021-06.",
      ),
    month: z
      .string()
      .regex(/^\d{4}-\d{2}$/)
      .nullish()
      .describe(
        "Snapshot a single month, 'YYYY-MM' between 2019-01 and 2021-06. With timeline, sets the starting month.",
      ),
    limit: z
      .number()
      .int()
      .min(1)
      .max(500)
      .nullish()
      .describe("How many of the busiest routes to draw. Defaults to 300."),
  }),
  component: Routemap,
});

export const trajectory = defineComponent({
  name: "Trajectory",
  description:
    "One aircraft's flown path, drawn on a map with an altitude-against-time profile beneath it, and any detected events (orbits, sustained climbs or descents, sharp turns) marked on both. It fetches the path itself from the aircraft's address — it needs no events and no prior tool call. Give it either `segment: 'current-flight'` or an explicit from/to. Use when the question is about what a single aircraft did — not for traffic over a region, which is Livemap.",
  props: z.object({
    title: z.string().describe("Short caption, e.g. 'N802E over the Gulf'"),
    icao24: z
      .string()
      .describe(
        "The aircraft's 24-bit transponder address as 6 hex characters, e.g. 'aae9af'. Not a callsign.",
      ),
    segment: z
      .literal("current-flight")
      .nullish()
      .describe(
        "Draw the aircraft's current flight — the component resolves where that flight began and ended from the observations themselves. Use this whenever the question is about an aircraft aloft now, or when someone picks one off a Livemap. Mutually exclusive with from/to.",
      ),
    from: z
      .string()
      .nullish()
      .describe(
        "Start of the interval as an ISO 8601 UTC timestamp, e.g. '2026-07-20T13:00:00Z'. Required unless `segment` is given — a path has no default interval.",
      ),
    to: z
      .string()
      .nullish()
      .describe(
        "End of the interval as an ISO 8601 UTC timestamp. Required unless `segment` is given.",
      ),
    highlight: z
      .enum(TRAJECTORY_EVENT_KINDS)
      .nullish()
      .describe(
        "Event kind to emphasise; the others stay drawn but recede. Omit to weight them equally.",
      ),
  }),
  component: Trajectory,
});

export const trendChart = defineComponent({
  name: "TrendChart",
  description:
    "Flight volume over time (2019-01 to 2021-06) as an area chart — the COVID collapse curve. The points come from a pre-aggregated timeline; you never type them. Use for any question about how traffic changed over time.",
  props: z.object({
    title: z
      .string()
      .describe("Short caption, e.g. 'Daily flights through the pandemic'"),
    granularity: z
      .enum(["day", "month"])
      .nullish()
      .describe(
        "day (default) shows the raw collapse cliff; month smooths it to the trend.",
      ),
    markers: z
      .array(
        z.object({
          date: z
            .string()
            .describe("'YYYY-MM-DD', must lie within 2019-01 to 2021-06"),
          label: z.string().describe("Short label, e.g. 'US travel ban'"),
        }),
      )
      .max(4)
      .nullish()
      .describe(
        "Vertical event markers. Only well-known dated events you are certain of — never invent or guess dates.",
      ),
  }),
  component: TrendChart,
});

export const flightSwarm = defineComponent({
  name: "FlightSwarm",
  description:
    "A real day of traffic replayed as moving dots — every flight travels origin→destination on a shared clock, so thousands of dots draining to hundreds IS the COVID collapse. One date for a single day; two dates side by side for a before/after (match weekdays, e.g. 2019-04-03 vs 2020-04-01, both Wednesdays). The most dramatic COVID visual; positions are interpolated between airports, not radar tracks. You set the opening state only — the reader can change days, region, projection and speed on the component itself.",
  props: z.object({
    title: z.string().describe("Short caption, e.g. 'The sky, one year apart'"),
    dates: z
      .array(z.string().regex(/^\d{4}-\d{2}-\d{2}$/))
      .min(1)
      .max(2)
      .describe(
        "One or two days as 'YYYY-MM-DD', within 2019-01-01 to 2021-06-30. Two days render side by side on one clock.",
      ),
    bbox: z
      .array(z.number())
      .length(4)
      .nullish()
      .describe(
        "Region as [latMin, latMax, lonMin, lonMax] in degrees. Omit for the whole world. Europe [34, 62, -12, 32] shows the sharpest collapse.",
      ),
    durationSec: z
      .number()
      .int()
      .min(15)
      .max(120)
      .nullish()
      .describe("Wall-clock seconds one simulated day takes. Defaults to 45."),
    globe: z
      .boolean()
      .nullish()
      .describe(
        "Render on the 3D globe instead of the flat map. Best for worldwide views.",
      ),
  }),
  component: FlightSwarm,
});

export const airlineTrends = defineComponent({
  name: "AirlineTrends",
  description:
    "Monthly flight volume for the busiest airlines (three-letter callsign prefixes like SWA, DAL, RYR), one line per airline. Set indexed to normalise each airline to its 2019 average (100 = pre-COVID level) — the view that answers who weathered COVID best.",
  props: z.object({
    title: z
      .string()
      .describe("Short caption, e.g. 'How the majors weathered COVID'"),
    top: z
      .number()
      .int()
      .min(1)
      .max(8)
      .nullish()
      .describe(
        "How many airlines to draw. Defaults to 5; more than 8 is unreadable.",
      ),
    indexed: z
      .boolean()
      .nullish()
      .describe(
        "Plot each airline as a percent of its own 2019 monthly average instead of raw counts.",
      ),
  }),
  component: AirlineTrends,
});

export const anomalyCards = defineComponent({
  name: "AnomalyCards",
  description:
    "The ranked anomalies from findAnomalies laid out as clickable cards, so the reader picks which one to investigate instead of you choosing for them. Use for an open 'what was strange' question when you want to offer the top few rather than commit to one — pair it inside a Stack with a Livemap of the same interval. Clicking a card asks for that aircraft's Trajectory, so do not also emit a Trajectory yourself. This is one of the few components whose data is its props: copy each event's fields straight from the findAnomalies result, unaltered, so the cards match the ranking you are describing. Rank is within a kind — never imply one kind's card outranks another's.",
  props: z.object({
    title: z
      .string()
      .nullish()
      .describe("Short caption, e.g. 'Strongest orbits, 20 Jul afternoon'"),
    events: z
      .array(
        z.object({
          callsign: z
            .string()
            .nullish()
            .describe(
              "The event's `callsign`; omit or null if the tool returned none.",
            ),
          icao24: z
            .string()
            .describe(
              "The event's `icao24` — 6 hex chars, the identity the card falls back to.",
            ),
          kind: z.enum(ANOMALY_KINDS).describe("The event's `kind`."),
          timesTypical: z
            .number()
            .describe(
              "The event's `timesTypical` — shown as '3.0× typical'. Within-kind only.",
            ),
          percentile: z
            .number()
            .describe(
              "The event's `percentile` as returned, a 0..1 share. The card phrases it.",
            ),
          startedAt: z
            .string()
            .describe("The event's `startedAt`, ISO 8601 UTC."),
          endedAt: z
            .string()
            .describe(
              "The event's `endedAt`, ISO 8601 UTC. With startedAt it makes the duration.",
            ),
          registration: z
            .string()
            .nullish()
            .describe(
              "The event's `registration` line verbatim if present (e.g. the US military block); a registration fact, never an operation.",
            ),
        }),
      )
      .min(1)
      .describe(
        "The ranked events to show as cards, strongest first, straight from findAnomalies.",
      ),
  }),
  component: AnomalyCards,
});

// No `root` is declared: the top-level statement may be any component, so a
// single-component answer is just `root = Livemap(...)` with no wrapper.
export const contrailLibrary = createLibrary({
  id: "contrail",
  components: [
    stack,
    textContent,
    statStrip,
    scanBadge,
    table,
    livemap,
    trafficDensity,
    routemap,
    trajectory,
    trendChart,
    airlineTrends,
    flightSwarm,
    anomalyCards,
  ],
});
