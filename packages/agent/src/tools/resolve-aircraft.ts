import { resolveAircraft as resolveAircraftQuery } from "@repo/db";
import { tool } from "ai";
import { z } from "zod";

/**
 * Callsign → transponder address. The one thing the tool set was missing.
 *
 * A `Trajectory` is addressed by `icao24` and users speak in callsigns, so for
 * a while the only way across that gap was `findAnomalies`, whose result
 * happens to carry both. The agent duly learned to rank rarity in order to
 * look up an address, and any aircraft that had done nothing unusual could not
 * be drawn (ADR-0009). This tool answers the lookup and nothing else — it
 * returns no percentile, no ranking, no events.
 */
export const resolveAircraft = tool({
  description:
    "Find which aircraft has been flying under a callsign, so you can address it. Returns transponder addresses (icao24) with when each was last seen — nothing about events or rarity. Use whenever the user names an aircraft by callsign and you need its address for a Trajectory. A callsign can be reused, so several candidates may come back; say which you picked, or ask.",
  inputSchema: z.object({
    callsign: z
      .string()
      .describe(
        "The radio callsign, e.g. 'UAL221' or 'N802E'. Case and padding do not matter.",
      ),
    lookbackSeconds: z
      .number()
      .int()
      .min(1)
      .max(30 * 24 * 60 * 60)
      .nullish()
      .describe(
        "How far back to search, in seconds. Defaults to a week. Widen only when the user means an older flight — a daily-repeated callsign returns a different aircraft per day.",
      ),
  }),
  execute: async ({ callsign, lookbackSeconds }) => {
    const { matches, scanBadge } = await resolveAircraftQuery({
      callsign,
      ...(lookbackSeconds != null ? { lookbackSeconds } : {}),
    });

    if (matches.length === 0) {
      return {
        callsign,
        matches: [],
        // The badge stays on the empty result: "the period searched" below is
        // a claim about a real scan, and this is its receipt.
        scanBadge,
        // Not "there is no such flight": the record starts when Ingestion did
        // and covers the continental US only, so absence here is a statement
        // about coverage and must be reported as one.
        note:
          `No aircraft observed under the callsign ${callsign} in the period searched. ` +
          "That means it was not seen over the continental US in the live record — " +
          "not that the flight does not exist. It may have flown outside the coverage " +
          "area, before ingestion began, or under a different callsign.",
      };
    }

    return {
      callsign,
      matches,
      scanBadge,
      ...(matches.length > 1
        ? {
            note:
              `${matches.length} aircraft have flown under ${callsign} in the period searched. ` +
              "Pick by when each was last seen, and say which one you chose.",
          }
        : {}),
    };
  },
});
