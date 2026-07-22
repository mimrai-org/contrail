import type { InferUITools, UIMessage } from "ai";

import { explainAnomaly } from "./explain-anomaly";
import { findAnomalies } from "./find-anomalies";
import { getFlightTimeline } from "./get-flight-timeline";
import { withProgress, type StepData } from "./progress";
import { resolveAircraft } from "./resolve-aircraft";
import { summarizeAirlines } from "./summarize-airlines";
import { summarizeAirspace } from "./summarize-airspace";
import { summarizeCovidImpact } from "./summarize-covid-impact";
import { summarizeRoutes } from "./summarize-routes";

/**
 * The agent's tools — server-side functions the model calls in order to reason.
 *
 * Not to be confused with the OpenUI `toolProvider` fetchers in @repo/ui, which
 * are client-side and resolve a component's parameters into rows. These two
 * things share a word and nothing else: these run in the Trigger.dev task and
 * return small aggregates to the model; those run in the browser and return
 * datasets the model never sees.
 *
 * The anomaly three are meant to be called in sequence, and there is no planner
 * deciding that (spec §7) — the descriptions carry the ordering. `findAnomalies`
 * ranks and yields event ids, `getFlightTimeline` widens to everything one
 * aircraft did, `explainAnomaly` produces the numbers behind a single claim.
 * None of them returns state vectors: the flown path reaches the screen through
 * the `Trajectory` component's own fetch, never through the context.
 *
 * `resolveAircraft` stands apart from that sequence on purpose. It is the only
 * way from a callsign to a transponder address, and it returns no ranking —
 * before it existed, `findAnomalies` was the only tool carrying both, so the
 * agent ranked rarity in order to look something up and aircraft that had done
 * nothing unusual could not be drawn at all (ADR-0009).
 */
export const tools = withProgress({
  resolveAircraft,
  summarizeAirspace,
  summarizeRoutes,
  summarizeCovidImpact,
  summarizeAirlines,
  findAnomalies,
  getFlightTimeline,
  explainAnomaly,
});

/**
 * The chat's message type, narrowed so both halves are typed end to end: the
 * tool map, and the `data-step` progress parts `withProgress` emits.
 *
 * `apps/web` reads this back through `InferChatUIMessage<typeof contrailAgent>`
 * rather than importing it directly, so the frontend cannot drift from what the
 * agent actually streams.
 */
// Not intersected with UIDataTypes: that is `Record<string, unknown>`, and its
// index signature widens the part union to `data-${string}`, which no longer
// narrows to `data-step` on the client. The bare map still satisfies the
// constraint and keeps the key literal.
export type ContrailDataTypes = { step: StepData };
export type ContrailUIMessage = UIMessage<
  unknown,
  ContrailDataTypes,
  InferUITools<typeof tools>
>;

export type { StepData };

export {
  resolveAircraft,
  summarizeAirlines,
  summarizeAirspace,
  summarizeCovidImpact,
  summarizeRoutes,
  findAnomalies,
  getFlightTimeline,
  explainAnomaly,
};
