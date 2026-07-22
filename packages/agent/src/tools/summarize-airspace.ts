import { querySummarizeAirspace } from "@repo/db";
import { tool } from "ai";
import { z } from "zod";

/**
 * What the model may learn about the live airspace.
 *
 * Deliberately returns aggregates, never state vectors. The model needs enough
 * to reason and to write an accurate sentence; the aircraft themselves reach
 * the Livemap through the web read API, so they never enter the context.
 */
export const summarizeAirspace = tool({
  description:
    "Summarise the aircraft currently aloft: how many, their altitude and speed distribution, and which countries they are registered in. Optionally restrict to a bounding box. Also returns a `scanBadge` string to copy into a ScanBadge component. Call this before stating any number about live traffic.",
  inputSchema: z.object({
    bbox: z
      .object({
        latMin: z.number().min(-90).max(90),
        latMax: z.number().min(-90).max(90),
        lonMin: z.number().min(-180).max(180),
        lonMax: z.number().min(-180).max(180),
      })
      .nullish()
      .describe(
        "Region to restrict to, in degrees. Omit for all of the continental US.",
      ),
    sinceSeconds: z
      .number()
      .int()
      .min(60)
      .max(3600)
      .default(120)
      .describe("Lookback window. 120 s guarantees at least one ingestion poll."),
  }),
  execute: async ({ bbox, sinceSeconds }) => {
    const summary = await querySummarizeAirspace({
      bbox: bbox ?? undefined,
      sinceSeconds,
    });

    if (summary.aircraft === 0) {
      return {
        aircraft: 0,
        note: "No aircraft in this region and window. The ingestion chain may be stopped, or the box may be empty.",
        // The badge still applies: "nothing aloft" is a finding from a real
        // scan, and the badge is what separates it from a guess.
        scanBadge: summary.scanBadge,
      };
    }

    return summary;
  },
});
