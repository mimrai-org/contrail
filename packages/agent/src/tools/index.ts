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
 */
export const tools = {
  summarizeAirspace,
  summarizeRoutes,
  summarizeCovidImpact,
  summarizeAirlines,
};

export {
  summarizeAirlines,
  summarizeAirspace,
  summarizeCovidImpact,
  summarizeRoutes,
};
