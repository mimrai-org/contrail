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
  EVENT_KINDS,
  MAGNITUDE_UNITS,
  type EventKind,
  type FlightEventRow,
} from "./queries/flight-events";
export {
  queryFlightEvents,
  type FlightEventsParams,
} from "./queries/flight-events-read";
export {
  queryAnomalyRanking,
  type AnomalyRanking,
  type AnomalyRankingParams,
  type RankedEvent,
} from "./queries/anomaly-ranking";
export {
  formatScanBadge,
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
export { DEMO_WINDOW, type DemoWindow } from "./window";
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
