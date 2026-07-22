import {
  ALTITUDE_FLOOR_M,
  describeRegistrationBlock,
  MAGNITUDE_UNITS,
  queryAnomalyRanking,
} from "@repo/db";
import { tool } from "ai";
import { z } from "zod";

/**
 * The numbers behind one claim, so the agent can narrate rather than assert.
 *
 * Reuses the ranking query with an `eventId` filter instead of fetching the
 * row and recomputing beside it. The percentile has to come from the same
 * arithmetic over the same peer population that produced the ranking — two
 * implementations would be free to disagree, and the one place that must never
 * happen is the answer to "where does that number come from?".
 */
export const explainAnomaly = tool({
  description:
    "The evidence behind one detected event: what was measured, how it compares to the typical value for its kind, and what share of observed aircraft it exceeds. Call this before explaining why something is unusual, so the explanation carries real numbers.",
  inputSchema: z.object({
    eventId: z
      .string()
      .describe("The `eventId` from a findAnomalies or getFlightTimeline result."),
    from: z
      .string()
      .describe(
        "Start of the interval to compare against, ISO 8601 UTC. Use the same interval you ranked over, or the event's own interval.",
      ),
    to: z.string().describe("End of the comparison interval, ISO 8601 UTC."),
  }),
  execute: async ({ eventId, from, to }) => {
    const ranking = await queryAnomalyRanking({ from, to, eventId, limit: 1 });
    const event = ranking.events[0];

    if (!event) {
      return {
        note:
          `No event with id ${eventId} in this interval. Check the id came from a ` +
          "findAnomalies or getFlightTimeline result over the same interval — event " +
          "ids are derived from the event itself and are not guessable.",
      };
    }

    const durationSeconds = event.ended_at - event.started_at;

    return {
      eventId: event.event_id,
      icao24: event.icao24,
      callsign: event.callsign.trim() || null,
      kind: event.kind,
      registration: describeRegistrationBlock(event.icao24),

      measured: {
        magnitude: event.magnitude,
        unit: MAGNITUDE_UNITS[event.kind],
        durationSeconds,
        // The count of state vectors behind the event. A 4-point event and a
        // 90-point event are different weights of evidence *within a kind* —
        // across kinds they are not, because each detector has its own
        // structural sample count (a sharp turn is two vectors by definition).
        supportingVectors: event.points,
        altitudeM: event.alt_m,
        at: { lat: event.lat, lon: event.lon },
        startedAt: new Date(event.started_at * 1000).toISOString(),
      },

      comparison: {
        typicalForKind: event.typical,
        timesTypical: event.timesTypical,
        percentile: event.percentile,
        aircraftWithThisKind: event.kindAircraft,
        aircraftObserved: ranking.peerAircraft,
        phrasing:
          `Exceeds ${event.percentile}% of the ${ranking.peerAircraft} aircraft observed in ` +
          "this window. Say it that way: the data carries no aircraft type, so " +
          "'comparable aircraft' is a claim you cannot support. `timesTypical` compares " +
          "only against the same kind of event.",
      },

      caveats: [
        `Detection requires the aircraft to be above ${ALTITUDE_FLOOR_M} m. Below that, ` +
          "approach and departure manoeuvres are normal flying and would swamp the " +
          "signal, so behaviour there is not examined at all.",
        "This is a kinematic measurement — what the aircraft did. It is not evidence " +
          "of why, of intent, or of mission.",
        `Comparison population is the interval ${from} to ${to}, inside the rolling ` +
          `data Window (approximately the last few hours of live airspace).`,
      ],

      scanBadge: ranking.scanBadge,
    };
  },
});
