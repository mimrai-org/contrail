import { querySummarizeAirlines } from "@repo/db";
import { tool } from "ai";
import { z } from "zod";

/**
 * What the model may learn about individual airlines.
 *
 * Airlines are three-letter ICAO callsign prefixes (SWA, DAL, RYR…) — the one
 * piece of operator identity this dataset carries. Aggregates only: yearly
 * totals and two derived percentages per airline. The month-by-month curves
 * belong to the AirlineTrends component.
 */
export const summarizeAirlines = tool({
  description:
    "Compare the busiest airlines (by three-letter callsign prefix, e.g. SWA=Southwest, DAL=Delta, RYR=Ryanair) across the COVID era: 2019 and 2020 flight totals, the percentage drop, and 2021-H1 volume as a percent of 2019-H1 (recovery). Also returns a `scanBadge` string to copy into a ScanBadge component. Call this before naming or ranking an airline.",
  inputSchema: z.object({
    top: z
      .number()
      .int()
      .min(1)
      .max(20)
      .default(8)
      .describe("How many of the busiest airlines to compare."),
  }),
  // Passes `scanBadge` through verbatim and drops the raw `scan` counters:
  // the badge is the sentence the model may quote, and the counters behind it
  // are for the badge to prove itself, not for the model to restate.
  execute: async ({ top }) => {
    const { airlines, scanBadge } = await querySummarizeAirlines({ top });
    return { airlines, scanBadge };
  },
});
