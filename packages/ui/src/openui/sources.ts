/**
 * The read endpoints an OpenUI component may resolve its parameters against.
 *
 * This map is the whole client-side data surface. It is deliberately closed:
 * a component picks a source by name from this list, so it can never point at
 * an arbitrary URL.
 */
export const QUERY_SOURCES = {
  "live-planes": "/api/live-planes",
  "top-routes": "/api/top-routes",
  "route-months": "/api/route-months",
  "flights-timeline": "/api/flights-timeline",
  "airline-months": "/api/airline-months",
  "dead-routes": "/api/dead-routes",
  trajectory: "/api/trajectory",
  "flight-events": "/api/flight-events",
} as const;

export type QuerySource = keyof typeof QUERY_SOURCES;

/**
 * The subset a `Table` may name.
 *
 * Not every source is table-shaped. `Table` sends exactly `{limit}` and
 * renders whatever rows come back, so a source belongs here only if a row
 * limit alone is a complete query. `/api/trajectory` requires an `icao24` and
 * an interval, so a Table pointed at it would 400 every time — the agent must
 * not be handed that affordance. `/api/flight-events` is the same shape and is
 * excluded for the same reason.
 *
 * `Trajectory` reaches its endpoint directly, the same way `Livemap` does —
 * as do `route-months` and `airline-months`, whose rows carry dense series
 * arrays that only their own components can render.
 *
 * Typed as a non-empty tuple of literals rather than string[], so z.enum()
 * downstream produces the literal union and the `source` prop stays narrow all
 * the way into the generated spec.
 */
export const TABLE_SOURCE_NAMES = [
  "live-planes",
  "top-routes",
  "dead-routes",
  "flights-timeline",
] as const;

export type TableSource = (typeof TABLE_SOURCE_NAMES)[number];
