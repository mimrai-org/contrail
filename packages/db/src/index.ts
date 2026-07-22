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
  queryStatesCoverage,
  type LivePlaneRow,
  type BoundingBoxParams,
  type LivePlanesParams,
  type StatesCoverage,
} from "./queries/live-planes";
export {
  queryTrajectory,
  MAX_TRAJECTORY_VECTORS,
  type TrajectoryVector,
  type TrajectoryParams,
  type TrajectoryResult,
} from "./queries/trajectory";
export {
  resolveAircraft,
  assertCallsign,
  type AircraftMatch,
  type ResolveAircraftParams,
  type ResolveAircraftResult,
} from "./queries/resolve-aircraft";
export {
  queryFlightSegment,
  describeFlightSegment,
  AIRBORNE_RECENCY_SECONDS,
  COVERAGE_BBOX,
  EDGE_PROXIMITY_DEGREES,
  type FlightSegment,
  type SegmentStartCause,
  type SegmentEndCause,
} from "./queries/flight-segment";
export {
  EVENT_KINDS,
  MAGNITUDE_UNITS,
  type EventKind,
  type FlightEventRow,
} from "./queries/flight-events";
export {
  queryEventExtent,
  queryFlightEvents,
  type EventExtent,
  type FlightEventsParams,
  type FlightEventsResult,
} from "./queries/flight-events-read";
export {
  queryAnomalyRanking,
  type AnomalyRanking,
  type AnomalyRankingParams,
  type RankedEvent,
} from "./queries/anomaly-ranking";
export {
  formatScanBadge,
  mergeScanStats,
  readScanStats,
  type ScanStats,
} from "./scan-stats";
export { describeRegistrationBlock } from "./icao24-blocks";
export {
  detect,
  DETECTOR_SQL,
  orbitDetectorSql,
  verticalRateDetectorSql,
  sharpTurnDetectorSql,
  ALTITUDE_FLOOR_M,
  MAX_SAMPLE_GAP_SECONDS,
  ORBIT,
  VERTICAL_RATE,
  SHARP_TURN,
  type DetectedEvent,
  type DetectorParams,
} from "./queries/detectors";
export {
  rebuildFlightEvents,
  type DetectorRunStat,
  type RebuildFlightEventsParams,
  type RebuildFlightEventsResult,
} from "./flight-events-build";
export {
  currentWindow,
  WINDOW_LOOKBACK_HOURS,
  type AnalysisWindow,
} from "./window";
export {
  assertIcao24,
  assertInterval,
  resolveTimeWindow,
  MAX_INTERVAL_SECONDS,
  type TimeInterval,
  type TimeWindow,
  type TimeWindowParams,
} from "./queries/validate";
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
  type AirlinesSummary,
  type AirlinesSummaryParams,
} from "./queries/airlines-summary";
export {
  queryFlightSwarm,
  type SwarmDay,
  type FlightSwarmParams,
} from "./queries/flight-swarm";
export {
  queryTrafficDensity,
  queryTrafficDensityCoverage,
  type TrafficDensityRow,
  type TrafficDensityParams,
  type TrafficDensityCoverage,
} from "./queries/traffic-density";
