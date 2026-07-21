import { queryCovidImpact } from "@repo/db";
import { tool } from "ai";
import { z } from "zod";

/**
 * What the model may learn about the COVID collapse.
 *
 * Same contract as the other summaries: aggregates only, sized for a prompt —
 * 30 monthly totals, the two extreme days, the two headline percentages and
 * the route counts. The curve itself is the TrendChart's job, the network
 * animation the Routemap's; this exists so every number the model *states*
 * about the era is grounded.
 */
export const summarizeCovidImpact = tool({
  description:
    "Summarise how COVID-19 reshaped air traffic across 2019-01 to 2021-06: total flights per month, the busiest pre-COVID day, the quietest day of 2020, the deepest year-over-year monthly drop, how far the final month recovered, and how many routes vanished (flew in 2019, zero flights in 2021-H1). Also returns a `scanBadge` string to copy into a ScanBadge component. Call this before stating any number about the pandemic era.",
  inputSchema: z.object({}),
  execute: async () => queryCovidImpact(),
});
