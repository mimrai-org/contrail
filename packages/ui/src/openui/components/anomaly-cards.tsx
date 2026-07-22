"use client";

import type { ComponentRenderProps } from "@openuidev/react-lang";
import { useTriggerAction } from "@openuidev/react-lang";

import { Badge } from "@repo/ui/components/badge";
import { cn } from "@repo/ui/lib/utils";

/**
 * The three kinematic kinds, mirrored from `@repo/db`'s `EVENT_KINDS`.
 * `@repo/ui` does not import `@repo/db` (ticket 07); the enum is restated and
 * the labels/colours match `Trajectory` so a card and the path it opens read as
 * the same thing.
 */
export const ANOMALY_KINDS = ["orbit", "vertical_rate", "sharp_turn"] as const;
type AnomalyKind = (typeof ANOMALY_KINDS)[number];

const KIND_LABEL: Record<AnomalyKind, string> = {
  orbit: "Orbit",
  vertical_rate: "Vertical rate",
  sharp_turn: "Sharp turn",
};

const KIND_COLOR: Record<AnomalyKind, string> = {
  orbit: "#f59e0b",
  vertical_rate: "#a78bfa",
  sharp_turn: "#fb7185",
};

export interface AnomalyCardItem {
  // Every field is optional at runtime even though the agent is asked for all of
  // them: openui-lang renders each card while its props are still streaming in,
  // so a field is `undefined` until its token arrives — and a card must never
  // throw mid-stream on a value that has not landed yet.
  /** Radio callsign; falls back to the icao24 when the aircraft flew untagged. */
  callsign?: string | null;
  /** 24-bit transponder address, 6 hex chars — the stable identity. */
  icao24?: string | null;
  kind?: AnomalyKind | null;
  /** `|magnitude|` as a multiple of this kind's median here. Within-kind only. */
  timesTypical?: number | null;
  /** Share of aircraft this Event exceeds, 0..1 — always phrased "among aircraft
   * observed in this window", never "comparable aircraft". */
  percentile?: number | null;
  /** Event start, ISO 8601 UTC. */
  startedAt?: string | null;
  /** Event end, ISO 8601 UTC. */
  endedAt?: string | null;
  /** Registration fact (e.g. the US military ICAO block), never an operation.
   * Present only when the tool attached one. */
  registration?: string | null;
}

export interface AnomalyCardsProps {
  title?: string | null;
  events: AnomalyCardItem[];
}

/** Whole seconds → a short human duration. Events run tens of minutes, so
 * minutes is the right grain; sub-minute rounds up rather than reading "0 min". */
function formatDuration(
  startedAt?: string | null,
  endedAt?: string | null,
): string {
  if (!startedAt || !endedAt) return "—";
  const seconds = (Date.parse(endedAt) - Date.parse(startedAt)) / 1000;
  if (!Number.isFinite(seconds) || seconds <= 0) return "—";
  const minutes = Math.round(seconds / 60);
  if (minutes < 1) return "<1 min";
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return rest ? `${hours} h ${rest} min` : `${hours} h`;
}

/** 0..1 → a percentile with two decimals, capped just below 100 so a value that
 * rounds to 1.0000 does not read as the impossible "100.00th percentile". */
function formatPercentile(percentile: number): string {
  const pct = Math.min(percentile * 100, 99.99);
  return `${pct.toFixed(2)}th percentile`;
}

/**
 * The ranked entry point of the investigation workspace: instead of the agent
 * naming one anomaly, it lays several out as cards and the reader picks. Each
 * card carries the numbers `findAnomalies` already reasoned about — this is a
 * data-as-props component (like `StatStrip`), because the cards must show
 * exactly what was ranked, not a re-query that could rank differently.
 *
 * Clicking a card turns the pick into a chat turn — the same `triggerAction`
 * path `Livemap` uses for a map click, so no new mechanism is introduced. The
 * agent answers a single-aircraft "replay" with a `Trajectory`, which is how a
 * click becomes a path.
 */
export function AnomalyCards({ props }: ComponentRenderProps<AnomalyCardsProps>) {
  const triggerAction = useTriggerAction();
  const events = props.events ?? [];
  if (events.length === 0) return null;

  return (
    <div className="flex flex-col gap-2">
      {props.title ? (
        <div className="text-muted-foreground text-xs font-medium tracking-wide uppercase">
          {props.title}
        </div>
      ) : null}
      {/* A wrapping grid rather than a row: inside a Stack next to a full-width
          map, one-or-two columns keeps the cards from stretching wide and
          fighting the map for width. */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        {events.map((event, i) => {
          const identity = event.callsign?.trim() || event.icao24 || null;
          const label = identity ?? "…";
          const kindLabel = event.kind ? (KIND_LABEL[event.kind] ?? event.kind) : null;
          const timesTypical =
            typeof event.timesTypical === "number" &&
            Number.isFinite(event.timesTypical)
              ? event.timesTypical
              : null;
          const percentile =
            typeof event.percentile === "number" &&
            Number.isFinite(event.percentile)
              ? event.percentile
              : null;
          const duration = formatDuration(event.startedAt, event.endedAt);
          return (
            <button
              key={`${event.icao24 ?? "?"}-${event.startedAt ?? i}`}
              type="button"
              // Nothing to open until we know which aircraft this is; the card
              // may still be streaming its identity in.
              disabled={identity === null}
              onClick={() =>
                identity &&
                triggerAction(
                  `Replay ${identity}'s ${(kindLabel ?? "manoeuvre").toLowerCase()} — show its trajectory.`,
                )
              }
              className={cn(
                "bg-card text-card-foreground rounded-xl border p-4 text-left",
                "transition-colors hover:bg-muted/50 focus-visible:ring-ring/50",
                "focus-visible:border-ring focus-visible:ring-[3px] focus-visible:outline-none",
                "disabled:cursor-default disabled:opacity-70",
              )}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold tabular-nums">{label}</span>
                {kindLabel ? (
                  <Badge
                    variant="outline"
                    style={event.kind ? { color: KIND_COLOR[event.kind] } : undefined}
                  >
                    {kindLabel}
                  </Badge>
                ) : null}
              </div>

              {event.registration ? (
                <div className="text-muted-foreground mt-1 text-xs">
                  {event.registration}
                </div>
              ) : null}

              {timesTypical !== null || duration !== "—" ? (
                <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-sm tabular-nums">
                  {timesTypical !== null ? (
                    <span>
                      <span className="font-medium">
                        {timesTypical.toFixed(1)}×
                      </span>{" "}
                      <span className="text-muted-foreground">typical</span>
                    </span>
                  ) : null}
                  {duration !== "—" ? (
                    <span className="font-medium">{duration}</span>
                  ) : null}
                </div>
              ) : null}

              {percentile !== null ? (
                <div className="text-muted-foreground mt-1 text-xs">
                  {formatPercentile(percentile)} · among aircraft observed in this
                  window
                </div>
              ) : null}
            </button>
          );
        })}
      </div>
    </div>
  );
}
