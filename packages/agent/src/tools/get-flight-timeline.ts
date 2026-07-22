import {
  ALTITUDE_FLOOR_M,
  describeRegistrationBlock,
  EVENT_KINDS,
  MAGNITUDE_UNITS,
  queryEventExtent,
  queryFlightEvents,
  type EventKind,
  type FlightEventRow,
} from "@repo/db";
import { tool } from "ai";
import { z } from "zod";

import { describeWindowOverlap } from "./window-check";

/**
 * What one aircraft did over an interval, as a sequence of detected events.
 *
 * Explicitly **not** the state vectors. The path itself is hundreds of points
 * that would tell the model nothing it can put in a sentence, and the
 * `Trajectory` component fetches them itself from the read API — so the flown
 * path reaches the screen without ever reaching the context. This tool is for
 * deciding *what to say* about a flight; `Trajectory` is for showing it.
 */
export const getFlightTimeline = tool({
  description:
    "The detected events on one aircraft over an interval, in time order, with summary stats. Use after findAnomalies to see what else the same aircraft did, or when the user asks what was unusual about a specific aircraft. Not a way to look an aircraft up: it answers only what an aircraft you already have the address for did unusually. Does not return the flown path — emit a Trajectory component to show that, which needs no result from here.",
  inputSchema: z.object({
    icao24: z
      .string()
      .describe("The aircraft's 24-bit address as 6 hex characters, e.g. 'ae089e'. Not a callsign."),
    from: z
      .string()
      .describe("Interval start, ISO 8601 UTC. Must lie inside the rolling data Window — see the system prompt for its current bounds."),
    to: z.string().describe("Interval end, ISO 8601 UTC."),
    kind: z.enum(EVENT_KINDS).nullish().describe("Restrict to one behaviour. Omit for all."),
  }),
  execute: async ({ icao24, from, to, kind }) => {
    const overlap = describeWindowOverlap(from, to, await queryEventExtent());
    if (overlap?.outcome === "outside") {
      return { icao24, events: [], outOfWindow: true, note: overlap.note };
    }

    // `withScan` because this result reaches the model, which must present its
    // provenance; the web marker fetch takes the bare rows. The badge covers
    // this read only — the extent check above is a bound lookup, not a search.
    const { events, scanBadge } = await queryFlightEvents(
      { icao24, from, to, kind },
      { withScan: true },
    );

    if (events.length === 0) {
      return {
        icao24,
        events: [],
        ...(overlap ? { windowNote: overlap.note } : {}),
        note:
          "No detected events for this aircraft in this interval, which is inside the " +
          "analysis Window and was searched. The aircraft may have been flying normally, " +
          `may not have been observed, or may have stayed below the ${ALTITUDE_FLOOR_M} m ` +
          "floor the detectors require.",
      };
    }

    const callsigns = [...new Set(events.map((e) => e.callsign.trim()).filter(Boolean))];

    return {
      icao24,
      // Usually one, but a callsign can change mid-flight; showing the set
      // beats silently picking the first.
      callsigns,
      registration: describeRegistrationBlock(icao24),
      eventCount: events.length,
      countsByKind: countByKind(events),
      firstEventAt: new Date(events[0]!.started_at * 1000).toISOString(),
      lastEventAt: new Date(
        Math.max(...events.map((e) => e.ended_at)) * 1000,
      ).toISOString(),
      altitudeRangeM: altitudeRange(events),
      events: events.map((event) => ({
        eventId: event.event_id,
        kind: event.kind,
        startedAt: new Date(event.started_at * 1000).toISOString(),
        durationSeconds: event.ended_at - event.started_at,
        magnitude: event.magnitude,
        magnitudeUnit: MAGNITUDE_UNITS[event.kind],
        altitudeM: event.alt_m,
      })),
      scanBadge,
    };
  },
});

function countByKind(events: FlightEventRow[]): Partial<Record<EventKind, number>> {
  const counts: Partial<Record<EventKind, number>> = {};
  for (const event of events) {
    counts[event.kind] = (counts[event.kind] ?? 0) + 1;
  }
  return counts;
}

/** null when no event carried an altitude — absent is not 0 m. */
function altitudeRange(events: FlightEventRow[]): { min: number; max: number } | null {
  const altitudes = events
    .map((e) => e.alt_m)
    .filter((alt): alt is number => alt != null);
  if (altitudes.length === 0) return null;
  return { min: Math.min(...altitudes), max: Math.max(...altitudes) };
}
