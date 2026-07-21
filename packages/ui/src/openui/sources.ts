/**
 * The read endpoints an OpenUI component may resolve its parameters against.
 *
 * This map is the whole client-side data surface. It is deliberately closed:
 * the agent picks a source by name from this list, so it can never point a
 * component at an arbitrary URL.
 */
export const QUERY_SOURCES = {
  "live-planes": "/api/live-planes",
  "top-routes": "/api/top-routes",
  "route-months": "/api/route-months",
  "flights-timeline": "/api/flights-timeline",
  "airline-months": "/api/airline-months",
  "dead-routes": "/api/dead-routes",
} as const;

export type QuerySource = keyof typeof QUERY_SOURCES;

/**
 * Typed as a non-empty tuple of literals rather than string[], so z.enum()
 * downstream produces the literal union and the component's `source` prop stays
 * narrow all the way into the generated spec.
 */
export const QUERY_SOURCE_NAMES = Object.keys(QUERY_SOURCES) as [
  QuerySource,
  ...QuerySource[],
];
