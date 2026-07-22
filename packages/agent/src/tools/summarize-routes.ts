import { querySummarizeRoutes } from "@repo/db";
import { tool } from "ai";
import { z } from "zod";

/**
 * What the model may learn about the historical route network.
 *
 * Same contract as summarizeAirspace: totals and a named top-N, never the arcs.
 * The Routemap fetches those itself.
 */
export const summarizeRoutes = tool({
  description:
    "Summarise the historical route network (2019-01 to 2021-06): how many distinct origin-destination routes exist, how many flights they carry, and the busiest few by airport code. Also returns a `scanBadge` string to copy into a ScanBadge component. Call this before naming a busy route.",
  inputSchema: z.object({
    top: z
      .number()
      .int()
      .min(1)
      .max(20)
      .default(5)
      .describe("How many of the busiest routes to name."),
  }),
  execute: async ({ top }) => querySummarizeRoutes({ top }),
});
