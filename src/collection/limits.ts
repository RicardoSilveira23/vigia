import type { AnalyticsClient, Failure } from "./client";
import { array, boolean, count, object, record, type Shape, string } from "./shape";

type ShapeValue<S> = S extends Shape<infer U> ? U : never;

// Limits discovery (R13). The queries read each dataset's `settings` node; the rules at the end
// are plain functions with no I/O.

const SETTING_FIELDS = `enabled
          maxDuration
          maxNumberOfFields
          maxPageSize
          notOlderThan
          availableFields`;

function settingsOf(dataset: string): string {
  return `${dataset} {
          ${SETTING_FIELDS}
        }`;
}

export const ZONE_DATASETS = [
  "httpRequestsAdaptiveGroups",
  "httpRequests1dGroups",
  "firewallEventsAdaptive",
  "firewallEventsAdaptiveByTimeGroups",
  "firewallEventsAdaptiveGroups",
] as const;

export const ACCOUNT_DATASETS = [
  "rumPageloadEventsAdaptiveGroups",
  "rumWebVitalsEventsAdaptiveGroups",
  "rumPerformanceEventsAdaptiveGroups",
] as const;

export const ZONE_SETTINGS_QUERY = `query SettingsZone($zoneTag: string) {
  viewer {
    zones(filter: { zoneTag: $zoneTag }) {
      settings {
        ${ZONE_DATASETS.map(settingsOf).join("\n        ")}
      }
    }
  }
}
`;

export const ACCOUNT_SETTINGS_QUERY = `query SettingsAccount($accountTag: string) {
  viewer {
    accounts(filter: { accountTag: $accountTag }) {
      settings {
        ${ACCOUNT_DATASETS.map(settingsOf).join("\n        ")}
      }
    }
  }
}
`;

export interface DatasetLimits {
  readonly enabled: boolean;
  /** Field names as Cloudflare lists them, such as `count` or `dimensions_datetimeHour`. */
  readonly availableFields: readonly string[];
  /** The oldest moment a query may reach back to, at the time of discovery. */
  readonly oldestDate: Date;
  /** The longest period one query may cover, in seconds. */
  readonly longestPeriodSeconds: number;
  readonly maxFields: number;
  readonly maxPageSize: number;
}

/** Limits per dataset name. A dataset Cloudflare did not report is absent. */
export type Limits = Readonly<Record<string, DatasetLimits>>;

const datasetSettings = object({
  enabled: boolean,
  maxDuration: count,
  maxNumberOfFields: count,
  maxPageSize: count,
  notOlderThan: count,
  availableFields: array(string),
});

type DatasetSettings = ShapeValue<typeof datasetSettings>;

const zoneShape = object({
  viewer: object({ zones: array(object({ settings: record(datasetSettings) })) }),
});

const accountShape = object({
  viewer: object({ accounts: array(object({ settings: record(datasetSettings) })) }),
});

type RawSettings = Record<string, DatasetSettings>;

function toLimits(raw: RawSettings, now: Date): Limits {
  const out: Record<string, DatasetLimits> = {};
  for (const name of Object.keys(raw)) {
    const s = raw[name];
    if (s === undefined) continue;
    out[name] = {
      enabled: s.enabled,
      availableFields: s.availableFields,
      oldestDate: new Date(now.getTime() - s.notOlderThan * 1000),
      longestPeriodSeconds: s.maxDuration,
      maxFields: s.maxNumberOfFields,
      maxPageSize: s.maxPageSize,
    };
  }
  return out;
}

export type ScopeLimits =
  | { readonly ok: true; readonly limits: Limits }
  | { readonly ok: false; readonly failure: Failure };

export interface DiscoveredLimits {
  readonly zone: ScopeLimits;
  readonly account: ScopeLimits;
}

/**
 * Reads the limits of the zone and of the account. The two reads are independent: if one fails,
 * the other still counts, so only what depends on the failed one is skipped.
 */
export async function discoverLimits(
  client: AnalyticsClient,
  tags: { readonly zoneTag: string; readonly accountTag: string },
  now: Date,
): Promise<DiscoveredLimits> {
  const [zone, account] = await Promise.all([
    client.query({
      query: ZONE_SETTINGS_QUERY,
      variables: { zoneTag: tags.zoneTag },
      shape: zoneShape,
    }),
    client.query({
      query: ACCOUNT_SETTINGS_QUERY,
      variables: { accountTag: tags.accountTag },
      shape: accountShape,
    }),
  ]);
  const first = (settings: RawSettings | undefined): ScopeLimits =>
    settings === undefined
      ? {
          ok: false,
          failure: { kind: "malformed", reason: "data.viewer: missing", attempts: 1 },
        }
      : { ok: true, limits: toLimits(settings, now) };
  return {
    zone: zone.ok
      ? first(zone.data.viewer.zones[0]?.settings)
      : { ok: false, failure: zone.failure },
    account: account.ok
      ? first(account.data.viewer.accounts[0]?.settings)
      : { ok: false, failure: account.failure },
  };
}

export interface PlannedQuery {
  readonly dataset: string;
  /** Every field the query asks for, in Cloudflare's names. */
  readonly fields: readonly string[];
  readonly start: Date;
  readonly end: Date;
}

export type CanRun =
  | { readonly ok: true }
  | {
      readonly ok: false;
      readonly reason:
        | "unknown-dataset"
        | "disabled"
        | "field-unavailable"
        | "too-many-fields"
        | "too-old"
        | "period-too-long";
      /** The field that is missing, when the reason is `field-unavailable`. */
      readonly field?: string;
    };

/** Whether a planned query fits the limits Cloudflare reports. */
export function canRun(limits: Limits, query: PlannedQuery): CanRun {
  const dataset = limits[query.dataset];
  if (dataset === undefined) return { ok: false, reason: "unknown-dataset" };
  if (!dataset.enabled) return { ok: false, reason: "disabled" };
  const missing = query.fields.find((field) => !dataset.availableFields.includes(field));
  if (missing !== undefined) return { ok: false, reason: "field-unavailable", field: missing };
  if (query.fields.length > dataset.maxFields) return { ok: false, reason: "too-many-fields" };
  if (query.start.getTime() < dataset.oldestDate.getTime()) return { ok: false, reason: "too-old" };
  if ((query.end.getTime() - query.start.getTime()) / 1000 > dataset.longestPeriodSeconds) {
    return { ok: false, reason: "period-too-long" };
  }
  return { ok: true };
}
