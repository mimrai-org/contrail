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
 * How much of the flight either side of the Event the replay should show, in
 * seconds.
 *
 * An Event drawn edge to edge has no run-in and no run-out, and a manoeuvre
 * with nothing before it cannot be read as a departure from anything. Five
 * minutes is roughly a dozen polls — enough path to see what the aircraft was
 * doing beforehand, short enough that the Event still dominates the frame.
 */
const REPLAY_PADDING_SECONDS = 5 * 60;

/** ISO 8601 shifted by `seconds`; null when the timestamp has not streamed in yet. */
function shiftIso(
  iso: string | null | undefined,
  seconds: number,
): string | null {
  if (!iso) return null;
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return null;
  return new Date(ms + seconds * 1000).toISOString().replace(/\.\d{3}Z$/, "Z");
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
export function AnomalyCards({
  props,
}: ComponentRenderProps<AnomalyCardsProps>) {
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
          const kindLabel = event.kind
            ? (KIND_LABEL[event.kind] ?? event.kind)
            : null;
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
          // Everything the replay needs, travelling with the click. The card
          // already holds the address and the Event's interval; without them
          // the agent had to re-derive both from an events tool, which is the
          // coupling ADR-0009 removed from the Livemap. Unlike a Livemap click
          // this asks for an interval rather than the current flight — the
          // Event is a past moment, not necessarily this aircraft's last one.
          const replayFrom = shiftIso(event.startedAt, -REPLAY_PADDING_SECONDS);
          const replayTo = shiftIso(event.endedAt, REPLAY_PADDING_SECONDS);
          const replayable =
            event.icao24 != null && replayFrom != null && replayTo != null;
          return (
            <button
              key={`${event.icao24 ?? "?"}-${event.startedAt ?? i}`}
              type="button"
              // Nothing to open until we know which aircraft this is and when;
              // the card may still be streaming those fields in.
              disabled={!replayable}
              onClick={() =>
                replayable &&
                triggerAction(
                  `Replay ${identity}'s ${(kindLabel ?? "manoeuvre").toLowerCase()} — ` +
                    `show the trajectory of icao24 ${event.icao24} from ${replayFrom} to ${replayTo}.`,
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
                    style={
                      event.kind ? { color: KIND_COLOR[event.kind] } : undefined
                    }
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
                  {formatPercentile(percentile)} · among aircraft observed in
                  this window
                </div>
              ) : null}
            </button>
          );
        })}
      </div>
    </div>
  );
}
