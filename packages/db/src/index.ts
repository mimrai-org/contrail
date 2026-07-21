export {
  clickhouse,
  closeClickHouse,
  createDbClient,
  type DbClientOptions,
} from "./client";
export { insertStates, type StateInsert } from "./insert";
export {
  queryTopRoutes,
  type RouteRow,
  type TopRoutesParams,
} from "./queries/top-routes";
export {
  queryLivePlanes,
  type LivePlaneRow,
  type BoundingBoxParams,
  type LivePlanesParams,
} from "./queries/live-planes";
export {
  querySummarizeAirspace,
  type AirspaceSummaryRow,
  type AirspaceSummaryParams,
} from "./queries/airspace-summary";
export {
  querySummarizeRoutes,
  type RoutesSummaryRow,
  type RoutesSummaryParams,
} from "./queries/routes-summary";
export {
  queryRouteMonths,
  type MonthlyRouteRow,
  type RouteMonthsParams,
} from "./queries/route-months";
export {
  queryFlightsTimeline,
  type TimelinePointRow,
  type FlightsTimelineParams,
} from "./queries/flights-timeline";
export {
  queryAirlineMonths,
  type AirlineMonthsRow,
  type AirlineMonthsParams,
} from "./queries/airline-months";
export {
  queryDeadRoutes,
  DEAD_ROUTE_MIN_FLIGHTS_2019,
  type DeadRouteRow,
  type DeadRoutesParams,
} from "./queries/dead-routes";
export {
  queryCovidImpact,
  type CovidImpactSummary,
} from "./queries/covid-summary";
export {
  querySummarizeAirlines,
  type AirlineImpactRow,
  type AirlinesSummaryParams,
} from "./queries/airlines-summary";
export {
  queryFlightSwarm,
  type SwarmDay,
  type FlightSwarmParams,
} from "./queries/flight-swarm";
