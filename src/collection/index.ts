// This module owns every write and all traffic to Cloudflare.
export type { BackupOptions, BackupResult } from "./backup";
export { backupStore } from "./backup";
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
export type { Dataset, DatasetContext, DatasetOutcome, DatasetResult } from "./datasets";
export { DATASETS, runDatasets } from "./datasets";
export type { CanRun, DatasetLimits, DiscoveredLimits, Limits, PlannedQuery } from "./limits";
export { canRun, discoverLimits } from "./limits";
export type { Scheduler } from "./scheduler";
export { RUN_INTERVAL_MS, startScheduler } from "./scheduler";
export type { Shape } from "./shape";
export type {
  BrowserTotalsRow,
  BrowserVitalsRow,
  DailyDay,
  DailyRow,
  HourlyRow,
  RunLogEntry,
  Store,
  WatchedDayRow,
  ZoneDailyRow,
} from "./store";
export { openStore, SchemaTooNewError, StoreFormatError } from "./store";
