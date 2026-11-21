import type { AnalyticsClient, Failure } from "./client";
import {
  anything,
  array,
  boolean,
  childPath,
  count,
  object,
  record,
  SAFE_KEY,
  type Shape,
  string,
} from "./shape";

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
  /** How far back a query may reach, in seconds before the moment it is asked. */
  readonly notOlderThanSeconds: number;
  /** Set when this dataset's settings were malformed; the dataset is then unusable. */
  readonly invalid?: string;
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

// Each dataset is validated on its own, so one malformed dataset does not fail the others.
const zoneShape = object({
  viewer: object({ zones: array(object({ settings: record(anything) })) }),
});

const accountShape = object({
  viewer: object({ accounts: array(object({ settings: record(anything) })) }),
});

type RawSettings = Record<string, unknown>;

function toLimits(raw: RawSettings): Limits {
  const out: Record<string, DatasetLimits> = {};
  for (const name of Object.keys(raw)) {
    // A name that is not plain is dropped: it cannot be a dataset this program asks for.
    if (!SAFE_KEY.test(name)) continue;
    const parsed = datasetSettings(raw[name], childPath("settings", name));
    if (!parsed.ok) {
      out[name] = {
        enabled: false,
        availableFields: [],
        notOlderThanSeconds: 0,
        longestPeriodSeconds: 0,
        maxFields: 0,
        maxPageSize: 0,
        invalid: `${parsed.path}: ${parsed.problem}`,
      };
      continue;
    }
    const s: DatasetSettings = parsed.value;
    out[name] = {
      enabled: s.enabled,
      availableFields: s.availableFields,
      notOlderThanSeconds: s.notOlderThan,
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
      : { ok: true, limits: toLimits(settings) };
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
        | "unavailable"
        | "disabled"
        | "end-before-start"
        | "field-unavailable"
        | "too-many-fields"
        | "too-old"
        | "period-too-long";
      /** The field that is missing, when the reason is `field-unavailable`. */
      readonly field?: string;
      /** Why the dataset's settings could not be used, when the reason is `unavailable`. */
      readonly detail?: string;
    };

/** Whether a planned query fits the limits Cloudflare reports, at the moment `now`. */
export function canRun(limits: Limits, query: PlannedQuery, now: Date): CanRun {
  const dataset = Object.hasOwn(limits, query.dataset) ? limits[query.dataset] : undefined;
  if (dataset === undefined) return { ok: false, reason: "unknown-dataset" };
  if (dataset.invalid !== undefined) {
    return { ok: false, reason: "unavailable", detail: dataset.invalid };
  }
  if (query.end.getTime() < query.start.getTime()) return { ok: false, reason: "end-before-start" };
  if (!dataset.enabled) return { ok: false, reason: "disabled" };
  const missing = query.fields.find((field) => !dataset.availableFields.includes(field));
  if (missing !== undefined) return { ok: false, reason: "field-unavailable", field: missing };
  if (query.fields.length > dataset.maxFields) return { ok: false, reason: "too-many-fields" };
  const oldest = now.getTime() - dataset.notOlderThanSeconds * 1000;
  if (query.start.getTime() < oldest) return { ok: false, reason: "too-old" };
  if ((query.end.getTime() - query.start.getTime()) / 1000 > dataset.longestPeriodSeconds) {
    return { ok: false, reason: "period-too-long" };
  }
  return { ok: true };
}

/**
 * Whether a run's reason is a limits refusal that means the plan does not provide the dataset: it
 * is disabled, a field is unavailable, or Cloudflare does not report it. Reporting reads the run
 * log with this; the wording is written by `refusal` and `usable` in `limits-access.ts`.
 */
export function isPlanRefusal(reason: string | null): boolean {
  if (reason === null) return false;
  return /cannot be queried: (disabled|field-unavailable|not reported by discovery|no history is served)/.test(
    reason,
  );
}
