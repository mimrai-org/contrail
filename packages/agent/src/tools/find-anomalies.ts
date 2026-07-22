import {
  describeRegistrationBlock,
  EVENT_KINDS,
  MAGNITUDE_UNITS,
  queryAnomalyRanking,
  queryEventExtent,
  type RankedEvent,
} from "@repo/db";
import { tool } from "ai";
import { z } from "zod";

import { describeWindowOverlap } from "./window-check";

/**
 * The entry point for "what was strange here?".
 *
 * Ranking runs live against the aircraft observed alongside each Event, so the
 * percentiles this returns are only valid for the interval asked for — which
 * is why the interval is required rather than defaulted to the Window. A tool
 * that silently substituted the Window would answer a question nobody asked
 * and label it with the dates they gave.
 */
export const findAnomalies = tool({
  description:
    "Rank the unusual flight behaviours detected in an interval, strongest first, with each one's percentile among the aircraft observed alongside it. Omit `kind` to get the top events of each kind — orbits, sustained climbs or descents, and sharp turns are ranked separately and cannot be ordered against each other. Call this before claiming anything is unusual, rare or extreme — and only then. It is a ranking, not an aircraft directory: never call it to find an aircraft's address or to set up a Trajectory, which fetches its own path.",
  inputSchema: z.object({
    from: z
      .string()
      .describe(
        "Interval start, ISO 8601 UTC. Must lie inside the rolling data Window — see the system prompt for its current bounds.",
      ),
    to: z.string().describe("Interval end, ISO 8601 UTC. Must lie inside the data Window."),
    kind: z
      .enum(EVENT_KINDS)
      .nullish()
      .describe(
        "Restrict to one behaviour. Omit to see the strongest of each kind, which is the right default for an open question like 'what was strangest'.",
      ),
    bbox: z
      .object({
        latMin: z.number().min(-90).max(90),
        latMax: z.number().min(-90).max(90),
        lonMin: z.number().min(-180).max(180),
        lonMax: z.number().min(-180).max(180),
      })
      .nullish()
      .describe("Region to restrict to, in degrees. Omit for all of the continental US."),
    limit: z
      .number()
      .int()
      .min(1)
      .max(20)
      .default(5)
      .describe("How many events per kind. Keep small; these compete with your context."),
  }),
  execute: async ({ from, to, kind, bbox, limit }) => {
    const overlap = describeWindowOverlap(from, to, await queryEventExtent());
    // Return before querying: an out-of-Window scan costs a real ClickHouse
    // scan to produce an empty list that reads like a finding.
    if (overlap?.outcome === "outside") {
      return { events: [], outOfWindow: true, note: overlap.note };
    }

    const ranking = await queryAnomalyRanking({
      from,
      to,
      kind,
      bbox: bbox ?? undefined,
      limit,
    });

    if (ranking.events.length === 0) {
      return {
        events: [],
        // Unhedged, because the Window check above already ruled out the other
        // explanation: this interval genuinely was searched.
        note:
          "No detected events in this interval and region. This interval is inside " +
          "the analysis Window and was searched — nothing crossed the detector " +
          "thresholds. That is a real finding and can be reported as one.",
        ...(overlap ? { windowNote: overlap.note } : {}),
      };
    }

    return {
      events: ranking.events.map(summarise),
      ...(overlap ? { windowNote: overlap.note } : {}),
      peerAircraft: ranking.peerAircraft,
      percentileBasis:
        `Percentiles are shares of the ${ranking.peerAircraft} aircraft observed in this ` +
        "interval. Say 'among aircraft observed in this window' — the data carries no " +
        "aircraft type, so 'comparable aircraft' would be a claim you cannot support.",
      scanBadge: ranking.scanBadge,
    };
  },
});

/**
 * One ranked Event, shaped for the model rather than for storage.
 *
 * Every number arrives with the words needed to state it correctly: the unit
 * belongs to the kind, and `timesTypical` is meaningless without the reminder
 * that it compares within a kind only. Handing over a bare 5.71 invites
 * "5.7× more extreme than the orbits", which is precisely the cross-kind
 * comparison the ranking refuses to make.
 */
function summarise(event: RankedEvent) {
  return {
    eventId: event.event_id,
    icao24: event.icao24,
    callsign: event.callsign.trim() || null,
    kind: event.kind,
    startedAt: new Date(event.started_at * 1000).toISOString(),
    endedAt: new Date(event.ended_at * 1000).toISOString(),
    magnitude: event.magnitude,
    magnitudeUnit: MAGNITUDE_UNITS[event.kind],
    timesTypical: event.timesTypical,
    percentile: event.percentile,
    altitudeM: event.alt_m,
    lat: event.lat,
    lon: event.lon,
    // Registration, never operation. See describeRegistrationBlock.
    registration: describeRegistrationBlock(event.icao24),
  };
}
