// This module owns every write and all traffic to Cloudflare.
export type {
  AnalyticsClient,
  ClientOptions,
  Failure,
  FailureKind,
  FetchLike,
  QueryRequest,
  QueryResult,
} from "./client";
export { CLOUDFLARE_API_URL, createAnalyticsClient } from "./client";
export type { Clock } from "./clock";
export { systemClock } from "./clock";
export type { CanRun, DatasetLimits, DiscoveredLimits, Limits, PlannedQuery } from "./limits";
export { canRun, discoverLimits } from "./limits";
export type { Shape } from "./shape";
