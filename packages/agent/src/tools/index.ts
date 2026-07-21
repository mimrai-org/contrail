import { explainAnomaly } from "./explain-anomaly";
import { findAnomalies } from "./find-anomalies";
import { getFlightTimeline } from "./get-flight-timeline";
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
 */
export const tools = {
  summarizeAirspace,
  summarizeRoutes,
  summarizeCovidImpact,
  summarizeAirlines,
  findAnomalies,
  getFlightTimeline,
  explainAnomaly,
};

export {
  summarizeAirlines,
  summarizeAirspace,
  summarizeCovidImpact,
  summarizeRoutes,
  findAnomalies,
  getFlightTimeline,
  explainAnomaly,
};
