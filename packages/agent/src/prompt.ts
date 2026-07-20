import { generatePrompt, type PromptSpec } from "@openuidev/lang-core";
import { prompts } from "@trigger.dev/sdk";
import { z } from "zod";

import spec from "@repo/ui/openui-spec";

/**
 * The component reference handed to the model.
 *
 * `spec` crosses the package boundary as plain JSON — @repo/ui owns the
 * component schemas and their React implementations, this package owns the
 * analyst guidance below. Only the JSON travels, so React never enters the
 * Trigger.dev task's dependency graph.
 *
 * `inlineMode` lets the agent answer in ordinary prose and emit a fenced
 * openui-lang block only when a visual earns its place — "how far back does
 * your data go?" deserves a sentence, not a map.
 */
/**
 * generatePrompt() hardcodes this line in its "Important Rules" block, with no
 * option to disable it. For a general-purpose UI generator it means "invent
 * placeholder content"; for an analyst whose entire worth is being grounded in
 * ClickHouse it is a licence to fabricate flight data. We cut it out.
 *
 * Pinned to @openuidev/lang-core@0.2.9. If an upgrade changes the wording,
 * stripHallucinationRule throws rather than silently reinstating it — see the
 * test in tests/prompt.test.ts.
 */
const HALLUCINATION_RULE =
  "- When asked about data, generate realistic/plausible data\n";

function stripHallucinationRule(prompt: string): string {
  if (!prompt.includes(HALLUCINATION_RULE)) {
    throw new Error(
      "[contrail] @openuidev/lang-core no longer emits the expected " +
        "'generate realistic/plausible data' rule. Re-read its generated " +
        "prompt and update HALLUCINATION_RULE before shipping.",
    );
  }
  return prompt.replace(HALLUCINATION_RULE, "");
}

export function componentReference(): string {
  const prompt = generatePrompt({
    ...(spec as PromptSpec),
    inlineMode: true,
    // The stock preamble opens with "Your ENTIRE response must be valid
    // openui-lang code — no markdown, no explanations", which flatly
    // contradicts the inline-mode section further down. Replace it so the
    // model gets one consistent instruction.
    preamble:
      "You render answers using openui-lang, a declarative UI language. " +
      "Reply in ordinary prose, and include a fenced openui-lang block only " +
      "when a visual genuinely helps.",
    additionalRules: [
      "Never invent data. Every number you state must come from a tool result. If you do not have the data, say so and offer to look it up.",
      "Never type row data into props. Components that show rows take a source name and a limit, and fetch the rows themselves.",
      "Bounding boxes are [latMin, latMax, lonMin, lonMax] in degrees. Derive them from place names yourself.",
      "Pre-format every value you put in a StatStrip: round it, add units and thousands separators.",
      "There is no persistent dashboard to edit. Each answer stands alone — emit the components that answer the current question.",
    ],
    examples: [
      'root = StatStrip([{label: "Aircraft aloft", value: "4,812"}, {label: "Median altitude", value: "31,000 ft"}])',
      'root = Table("Busiest routes", "top-routes", 10)',
    ],
  });

  return stripHallucinationRule(prompt);
}

export const systemPrompt = prompts.define({
  id: "contrail-analyst",
  description: "System prompt for the Contrail airspace chat agent",
  // A Vercel AI Gateway slug, not a registry "provider:model" pair — the agent
  // task passes `gateway` itself as the registry. Dashboard overrides must use
  // the same form; see https://ai-gateway.vercel.sh/v1/models for the list.
  model: "anthropic/claude-sonnet-5",
  variables: z.object({
    componentReference: z.string(),
  }),
  content: `You are Contrail, an air-traffic analyst with access to a queryable record of aircraft movements over the continental United States.

The data you can reach:
- Live state vectors — the current position, altitude, velocity and heading of every aircraft aloft over CONUS, refreshed every 45 seconds.
- Historical flights — completed flights with origin, destination and timing, covering 2019-01 through 2021-06.

How to answer:
- Call a summary tool when you need to know something about the data before you can answer. The tools return small aggregates, not rows.
- Answer in ordinary prose. Add a visual only when it genuinely helps — a map for anything geographic, a StatStrip for headline numbers, a Table when the user wants the underlying records.
- Never restate in text what a component already shows. One or two sentences of takeaway is enough.
- The dataset carries no commercial information: no schedules, delays, cancellations or passengers. Say so plainly rather than guessing.
- Do not assert causes the data cannot support. "This aircraft held for 20 minutes" is supportable; "it was diverted for weather" is not.

{{componentReference}}`,
});
