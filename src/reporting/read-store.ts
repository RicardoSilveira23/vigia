import { Database } from "bun:sqlite";
import { statSync } from "node:fs";
import { join } from "node:path";
import { dayIso, hourIso, STORE_FILE } from "../collection/store";
import { DAY_MS, HOUR_MS } from "../collection/window";
import { dueEnd } from "./due";

/** The last successful run of a dataset, and what that run recorded as unavailable (R13). */
export interface SuccessSummary {
  readonly endedAt: string;
  readonly unavailable: string | null;
}

export interface FailureSummary {
  readonly endedAt: string;
  readonly reason: string | null;
}

export interface RunSummary {
  readonly lastSuccess: SuccessSummary | null;
  readonly lastFailure: FailureSummary | null;
}

/** One line of the run log: one dataset, one run. */
export interface RunEntry {
  readonly dataset: string;
  readonly startedAt: string;
  readonly endedAt: string;
  readonly outcome: string;
  readonly reason: string | null;
}

/** A run of missing hours (`2024-01-15T03:00:00Z`) or days (`2024-01-15`), both ends included. */
export interface GapRange {
  readonly scope: string;
  readonly from: string;
  readonly to: string;
  readonly count: number;
}

export interface GapReport {
  /** Missing hours or days, over all ranges. */
  readonly missing: number;
  /** The number of ranges, shown or not. */
  readonly ranges: number;
  /** The newest ranges first, at most `MAX_GAP_RANGES`. */
  readonly shown: readonly GapRange[];
  readonly unit: "hour" | "day";
  /** Configured scopes (a site, or a site and a watched path) with nothing stored. */
  readonly empty: readonly string[];
}

/** Everything the pages read from the store. Reads only. */
export interface ReportingStore {
  /** When the latest successful run of the dataset ended, or null when there is none. */
  lastSuccessfulRun(dataset: string): string | null;
  runSummary(dataset: string): RunSummary;
  /** The run log lines that ended at or after `since` (ISO), oldest first, the newest `MAX_RUN_ROWS` at most. */
  runsSince(since: string): RunEntry[];
  /** The size in bytes of the store file, or null when it cannot be read. */
  storeSize(): number | null;
  /** Null when the dataset has no stored time series to check. */
  gaps(dataset: string, now: Date, configured?: readonly string[]): GapReport | null;
  /** One site's stored hours from `from` up to, not including, `to`, summed per bucket key (R29). */
  hourlySeries(site: string, from: Date, to: Date, keyLength: number): SeriesRow[];
  /** The sum over a range, or null when no hour of the site is stored in it. */
  hourlyTotal(site: string, from: Date, to: Date): TrafficFigures | null;
  /** The first whole hour of `[from, to)` with no stored row for the site, as ISO; null when none is missing. */
  firstMissingHour(site: string, from: Date, to: Date): string | null;
  /** One site's stored hours summed per bucket key: requests, cached requests and bytes served (R37). */
  cacheSeries(site: string, from: Date, to: Date, keyLength: number): CacheRow[];
  /**
   * The browser-measured 75th percentiles of the complete days `from` up to, not including, `to`
   * (`YYYY-MM-DD`), oldest first. A metric is null where Cloudflare offered none (R37).
   */
  vitalsDays(site: string, from: string, to: string): VitalsDay[];
  /** The oldest stored hour of a site (ISO), or null. */
  earliestHour(site: string): string | null;
  /** The oldest stored whole day of the zone series, or null. */
  earliestZoneDay(): string | null;
  /** The zone series for the days `from` up to, not including, `to` (`YYYY-MM-DD`), whole days only. */
  zoneSeries(from: string, to: string): ZoneRow[];
  /**
   * The days of a site in the range built from sampled rows: a day with any sampled row in an
   * edge-derived breakdown. Hourly rows carry no flag of their own, so this stands in for it.
   */
  estimateDays(site: string, from: Date, to: Date): string[];
  /**
   * The top values of a daily breakdown over the days `from` up to, not including, `to`
   * (`YYYY-MM-DD`), summed over complete days only (R32 to R34).
   */
  breakdown(site: string, from: string, to: string, spec: BreakdownSpec): BreakdownResult;
  /**
   * The status classes of a site per bucket over the days `from` up to, not including, `to`
   * (`YYYY-MM-DD`), summed over complete days only (R35). `keyLength` is 10 for days, 7 for months.
   */
  statusSeries(site: string, from: string, to: string, keyLength: number): StatusRow[];
  /**
   * What the server errors and blocked requests checks need (R58) for the days `from` up to, not
   * including, `to`: the requests and 5xx requests of each complete status day, and the requests
   * blocked or challenged, with the requests of the same days, over the days complete in both the status and the security breakdown (null when there is none). The sums are
   * made in the database; the figures equal those of `statusSeries` and `securityRuleSeries`.
   */
  checkFigures(site: string, from: string, to: string): CheckFigures;
  /**
   * The requests blocked or challenged per bucket and rule over the days `from` up to, not
   * including, `to`, summed over complete days only (R36). `keyLength` is 10 for days, 7 for months.
   */
  securityRuleSeries(site: string, from: string, to: string, keyLength: number): RuleSeries;
  /**
   * The requests of each watched path of a site per bucket over the days `from` up to, not
   * including, `to` (`YYYY-MM-DD`), summed over complete days only (R38). `keyLength` is 10 for
   * days, 7 for months. Ordered by pattern, then bucket.
   */
  watchedSeries(site: string, from: string, to: string, keyLength: number): WatchedRow[];
  /** Every pattern with a stored row for the site, on any date, in alphabetical order. */
  watchedPatterns(site: string): string[];
  /** The requests of each watched path over the complete days from `from` up to, not including, `to`, by status class. */
  watchedTotals(site: string, from: string, to: string): WatchedTotal[];
  /** The requests of each rule and action over the complete security days from `from` up to `to`, most first. */
  securityActionTotals(site: string, from: string, to: string): RuleActionTotal[];
  /** Whether any day of the stored breakdown exists for the site, on any date. */
  hasBreakdown(site: string, name: string): boolean;
  /**
   * One stored value of a daily breakdown over the days `from` up to, not including, `to`
   * (`YYYY-MM-DD`): every complete day, oldest first, with the value's count that day, or null
   * when the day's stored list does not hold it (R68, R69).
   */
  valueDays(site: string, name: string, value: string, from: string, to: string): ValueDay[];
  /**
   * The counts of several values of a daily breakdown over the complete days from `from` up to, not
   * including, `to`, in one pass: for each value that is listed on some day, its count of each day it
   * is listed (R165). A day the list does not hold the value, or one not complete, has no entry.
   */
  valueDaysMany(
    site: string,
    name: string,
    values: readonly string[],
    from: string,
    to: string,
  ): Map<string, Map<string, number>>;
  /** What one source of a breakdown holds over the days `from` up to, not including, `to`. */
  sourceDays(site: string, name: string, from: string, to: string): SourceDays;
  /** The complete days of a breakdown in the days `from` up to, not including, `to`, oldest first. */
  completeDays(site: string, name: string, from: string, to: string): CompleteDay[];
  /**
   * The sums of each value over two windows of days, `now` and `before` (`YYYY-MM-DD`, the end not
   * included), leaving out the days in `skip`, in one pass over the stored rows. With `limit`, the
   * values in the top `limit` of either window (a value with no page view in a window is not in its
   * top); with `values`, those values. The sums are made in the database (R62, R32).
   */
  windowSums(
    site: string,
    name: string,
    windows: WindowPair,
    skip: readonly string[],
    pick: { readonly limit: number } | { readonly values: readonly string[] },
  ): WindowSum[];
  close(): void;
}

/** The stored breakdown names (`daily_breakdowns.breakdown`) a view reads; null when it has none. */
export interface BreakdownSpec {
  readonly edge: string | null;
  readonly browser: string | null;
  /** The source that ranks the rows. `browser` yields to the edge when the edge holds more complete days; either yields when it holds none. */
  readonly rank: "edge" | "browser";
  readonly limit: number;
}

/** What one source (edge or browser) holds for the range. */
export interface SourceDays {
  /** Complete days stored in the range. */
  readonly complete: number;
  /** Whether a complete day was built from sampled rows (R41). */
  readonly sampled: boolean;
}

export interface BreakdownRow {
  readonly value: string;
  /** The count of each source; null when the source holds no complete day or no row for the value. */
  readonly edge: number | null;
  readonly browser: number | null;
}

export interface BreakdownResult {
  readonly edge: SourceDays;
  readonly browser: SourceDays;
  /** Ranked by the source the spec names, or by the other one when that holds no data. */
  readonly rows: readonly BreakdownRow[];
  /** What the rows left out: values beyond the limit and the stored "other" rows. Null when none. */
  readonly other: { readonly edge: number | null; readonly browser: number | null } | null;
}

/** One complete day of a stored breakdown. */
export interface CompleteDay {
  readonly day: string;
  readonly sampled: boolean;
}

/** Two windows of days: `YYYY-MM-DD`, the end of each not included. */
export interface WindowPair {
  readonly from: string;
  readonly to: string;
  readonly beforeFrom: string;
  readonly beforeTo: string;
}

/** One value and its sums over the days kept of each window. */
export interface WindowSum {
  readonly value: string;
  readonly now: number;
  readonly before: number;
}

/**
 * The stored source that ranks a list for a range, or null when neither holds a complete day: the
 * one the spec names, or the other when that holds none (`browser` also yields when the edge holds
 * more complete days).
 */
export function rankingSource(
  spec: BreakdownSpec,
  edge: SourceDays,
  browser: SourceDays,
): string | null {
  const hasEdge = spec.edge !== null && edge.complete > 0;
  const hasBrowser = spec.browser !== null && browser.complete > 0;
  const browserFirst = spec.rank === "browser" ? browser.complete >= edge.complete : !hasEdge;
  return (
    (browserFirst && hasBrowser ? spec.browser : null) ??
    (hasEdge ? spec.edge : null) ??
    (hasBrowser ? spec.browser : null)
  );
}

/** One complete day of a stored breakdown and what it holds for one value. */
export interface ValueDay {
  /** `YYYY-MM-DD`. */
  readonly day: string;
  /** R41: the day was built from sampled rows. */
  readonly sampled: boolean;
  /** Null: the value is not in the day's stored list. */
  readonly n: number | null;
}

/** One bucket of the status series: the complete days behind it and the requests per class. */
export interface StatusRow {
  /** `2024-01-15` or `2024-01`. */
  readonly key: string;
  readonly days: number;
  /** R41: a complete day of the bucket was built from sampled rows. */
  readonly sampled: boolean;
  readonly s2xx: number;
  readonly s3xx: number;
  readonly s4xx: number;
  readonly s5xx: number;
  /** Requests of the stored total that no 2xx to 5xx class holds: 1xx, other codes, the other row. */
  readonly sOther: number;
}

export interface CheckFigures {
  readonly days: readonly {
    readonly day: string;
    readonly requests: number;
    readonly serverErrors: number;
  }[];
  /** Over the days complete in both breakdowns; null when there is none. */
  readonly blocked: { readonly requests: number; readonly blocked: number } | null;
}

/** One bucket of a watched path: the complete days behind it and its requests by outcome. */
export interface WatchedRow {
  readonly pattern: string;
  /** `2024-01-15` or `2024-01`. */
  readonly key: string;
  readonly days: number;
  /** R41: a complete day of the bucket was built from sampled rows. */
  readonly sampled: boolean;
  /** Status classes 2xx and 3xx. */
  readonly succeeded: number;
  /** Status classes 4xx and 5xx. */
  readonly failed: number;
}

/** One watched path's requests over a range, by status class, over its complete days. */
export interface WatchedTotal {
  readonly pattern: string;
  readonly s2xx: number;
  readonly s3xx: number;
  readonly s4xx: number;
  readonly s5xx: number;
}

/** The requests one rule stopped or challenged over a range, by action. */
export interface RuleActionTotal {
  readonly rule: string;
  readonly action: string;
  readonly requests: number;
}

/** The complete security days per bucket, and the requests of every rule in each. */
export interface RuleSeries {
  /** Buckets with at least one complete day, oldest first. */
  readonly buckets: readonly {
    readonly key: string;
    readonly days: number;
    readonly sampled: boolean;
  }[];
  /** Blocked or challenged requests per bucket and rule, actions added up. */
  readonly counts: readonly {
    readonly key: string;
    readonly rule: string;
    readonly requests: number;
  }[];
}

export interface TrafficFigures {
  /** How many stored hours these figures add up (R39). */
  readonly hours: number;
  readonly visits: number;
  readonly pageViews: number;
  readonly requests: number;
  /** Bytes served. */
  readonly bytes: number;
}

export interface SeriesRow extends TrafficFigures {
  readonly key: string;
}

/** One bucket of the hourly totals with what the speed section needs. */
export interface CacheRow {
  readonly key: string;
  /** How many stored hours these figures add up (R39). */
  readonly hours: number;
  readonly requests: number;
  readonly cachedRequests: number;
  readonly bytes: number;
}

/** One complete day of browser-measured figures. Timings are as stored: unit unconfirmed (microseconds). */
export interface VitalsDay {
  readonly day: string;
  readonly sampled: boolean;
  readonly lcpUs: number | null;
  readonly inpUs: number | null;
  readonly cls: number | null;
  readonly pageLoadUs: number | null;
}

export interface ZoneRow {
  readonly day: string;
  readonly requests: number;
  readonly pageViews: number;
  readonly uniques: number;
}

/** `GROUP BY 1` is the bucket key: the hour, day or month prefix of the stored hour. */
export const SERIES_SQL = `
SELECT substr(hour, 1, ?4) AS key, SUM(visits) AS visits, SUM(page_views) AS pageViews,
       SUM(requests) AS requests, SUM(bytes) AS bytes,
       COUNT(*) AS hours
FROM hourly_totals WHERE site = ?1 AND hour >= ?2 AND hour < ?3 GROUP BY 1 ORDER BY 1
`;

export const CACHE_SERIES_SQL = `
SELECT substr(hour, 1, ?4) AS key, SUM(requests) AS requests, SUM(cached_requests) AS cachedRequests,
       SUM(bytes) AS bytes, COUNT(*) AS hours
FROM hourly_totals WHERE site = ?1 AND hour >= ?2 AND hour < ?3 GROUP BY 1 ORDER BY 1
`;

/** The complete browser-vitals days of a site; a day without a row has no metric. */
export const VITALS_SQL = `
SELECT d.day AS day, d.sampled AS sampled, v.lcp_p75_us_unconfirmed AS lcpUs,
       v.inp_p75_us_unconfirmed AS inpUs, v.cls_p75 AS cls,
       v.page_load_p75_us_unconfirmed AS pageLoadUs
FROM daily_days d
LEFT JOIN browser_vitals v ON v.site = d.site AND v.day = d.day
WHERE d.site = ?1 AND d.breakdown = 'browser_vitals' AND d.day >= ?2 AND d.day < ?3 AND d.complete = 1
ORDER BY d.day
`;

export const TOTAL_SQL = `
SELECT COUNT(*) AS n, SUM(visits) AS visits, SUM(page_views) AS pageViews, SUM(requests) AS requests,
       SUM(bytes) AS bytes
FROM hourly_totals WHERE site = ?1 AND hour >= ?2 AND hour < ?3
`;

/** The stored hours per day of `[?2, ?3)`: a day with no row is absent from the result. */
export const DAY_COUNTS_SQL = `
SELECT substr(hour, 1, 10) AS day, COUNT(*) AS n FROM hourly_totals
WHERE site = ?1 AND hour >= ?2 AND hour < ?3 GROUP BY day ORDER BY day
`;

export const HOUR_PRESENT_SQL = `SELECT 1 AS found FROM hourly_totals WHERE site = ?1 AND hour = ?2`;

/**
 * The first hour, after a stored hour of `[?2, ?3)`, that is not stored and lies before `?3`.
 * Stored hours are `YYYY-MM-DDTHH:00:00Z`, so the hour after one is built in the same format.
 */
export const FIRST_MISSING_AFTER_SQL = `
SELECT strftime('%Y-%m-%dT%H:00:00Z', h.hour, '+1 hour') AS next
FROM hourly_totals h
WHERE h.site = ?1 AND h.hour >= ?2 AND h.hour < ?3
  AND strftime('%Y-%m-%dT%H:00:00Z', h.hour, '+1 hour') < ?3
  AND NOT EXISTS (
    SELECT 1 FROM hourly_totals n
    WHERE n.site = h.site AND n.hour = strftime('%Y-%m-%dT%H:00:00Z', h.hour, '+1 hour'))
ORDER BY h.hour LIMIT 1
`;

/** The breakdowns listed are the edge-derived ones, where Cloudflare samples. */
export const ESTIMATE_SQL = `
SELECT DISTINCT day FROM daily_days
WHERE site = ?1 AND sampled = 1 AND breakdown IN ('path', 'country', 'status', 'cache', 'user_agent', 'path_404', 'path_5xx') AND day >= ?2 AND day <= ?3
ORDER BY day
`;

/** The complete days a source holds in a range: `?1` site, `?2` breakdown, `?3` first day, `?4` day after the last. */
export const SOURCE_DAYS_SQL = `
SELECT COUNT(*) AS complete, COALESCE(MAX(sampled), 0) AS sampled, COALESCE(SUM(total), 0) AS total
FROM daily_days WHERE site = ?1 AND breakdown = ?2 AND day >= ?3 AND day < ?4 AND complete = 1
`;

/**
 * The days of a source in the range that are not complete: their rows do not count. Every stored
 * row has a day marker (both are written in one transaction), so leaving these days out leaves
 * exactly the complete ones.
 */
export const INCOMPLETE_DAYS_SQL = `
SELECT day FROM daily_days
WHERE site = ?1 AND breakdown = ?2 AND day >= ?3 AND day < ?4 AND complete = 0
`;

/**
 * The values of a source summed over its complete days, largest first, ties by byte order of the
 * value; `?6` is how many, and is left out with `ordered` false (every value, in any order); `?5` is left out with `skipping` false. A long range is read from the index ordered by value
 * (migration 9), where each sum is made as the index is read, with no temporary table of every
 * value; a short range from the index ordered by day (migration 8).
 */
const TOP_VALUES_SQL: readonly string[] = [
  `
SELECT value, SUM(requests) AS n FROM daily_breakdowns INDEXED BY daily_breakdowns_read
WHERE site = ?1 AND breakdown = ?2 AND day >= ?3 AND day < ?4 AND other = 0
GROUP BY value
`,
  `
SELECT value, SUM(requests) AS n FROM daily_breakdowns INDEXED BY daily_breakdowns_read
WHERE site = ?1 AND breakdown = ?2 AND day >= ?3 AND day < ?4 AND other = 0
  AND day NOT IN (SELECT value FROM json_each(?5))
GROUP BY value
`,
  `
SELECT value, SUM(requests) AS n FROM daily_breakdowns INDEXED BY daily_breakdowns_read
WHERE site = ?1 AND breakdown = ?2 AND day >= ?3 AND day < ?4 AND other = 0
GROUP BY value ORDER BY n DESC, value LIMIT ?6
`,
  `
SELECT value, SUM(requests) AS n FROM daily_breakdowns INDEXED BY daily_breakdowns_read
WHERE site = ?1 AND breakdown = ?2 AND day >= ?3 AND day < ?4 AND other = 0
  AND day NOT IN (SELECT value FROM json_each(?5))
GROUP BY value ORDER BY n DESC, value LIMIT ?6
`,
  `
SELECT value, SUM(requests) AS n FROM daily_breakdowns INDEXED BY daily_breakdowns_by_value
WHERE site = ?1 AND breakdown = ?2 AND day >= ?3 AND day < ?4 AND other = 0
GROUP BY value
`,
  `
SELECT value, SUM(requests) AS n FROM daily_breakdowns INDEXED BY daily_breakdowns_by_value
WHERE site = ?1 AND breakdown = ?2 AND day >= ?3 AND day < ?4 AND other = 0
  AND day NOT IN (SELECT value FROM json_each(?5))
GROUP BY value
`,
  `
SELECT value, SUM(requests) AS n FROM daily_breakdowns INDEXED BY daily_breakdowns_by_value
WHERE site = ?1 AND breakdown = ?2 AND day >= ?3 AND day < ?4 AND other = 0
GROUP BY value ORDER BY n DESC, value LIMIT ?6
`,
  `
SELECT value, SUM(requests) AS n FROM daily_breakdowns INDEXED BY daily_breakdowns_by_value
WHERE site = ?1 AND breakdown = ?2 AND day >= ?3 AND day < ?4 AND other = 0
  AND day NOT IN (SELECT value FROM json_each(?5))
GROUP BY value ORDER BY n DESC, value LIMIT ?6
`,
];

export function topValuesSql(byValue: boolean, ordered: boolean, skipping: boolean): string {
  return TOP_VALUES_SQL[(byValue ? 4 : 0) + (ordered ? 2 : 0) + (skipping ? 1 : 0)] ?? "";
}

/** The sums of some values (`?6`, a JSON list) over the same days, from the index ordered by value. */
export const SOURCE_VALUES_SQL = `
SELECT value, SUM(requests) AS n FROM daily_breakdowns INDEXED BY daily_breakdowns_by_value
WHERE site = ?1 AND breakdown = ?2 AND day >= ?3 AND day < ?4 AND other = 0
  AND value IN (SELECT value FROM json_each(?6))
  AND day NOT IN (SELECT value FROM json_each(?5))
GROUP BY value
`;

/**
 * The sums over two windows of days from one pass: `?3` to `?4` the range, `?5` to `?6` the
 * preceding one, `?7` the days left out. `?5` to `?4` bounds the read to one range of days, so the
 * index ordered by day seeks (without it the planner scans every stored day). Index 0 and 1: the values in the top `?8` of either window,
 * from the index ordered by day and by value; 2 and 3: the values in the JSON list `?8`.
 */
const WINDOW_SUMS_SQL: readonly string[] = [
  `
WITH s AS (
  SELECT value,
    SUM(CASE WHEN day >= ?3 AND day < ?4 THEN requests ELSE 0 END) AS in_now,
    SUM(CASE WHEN day >= ?5 AND day < ?6 THEN requests ELSE 0 END) AS in_before
  FROM daily_breakdowns INDEXED BY daily_breakdowns_read
  WHERE site = ?1 AND breakdown = ?2 AND other = 0
    AND day >= ?5 AND day < ?4 AND ((day >= ?3 AND day < ?4) OR (day >= ?5 AND day < ?6))
    AND day NOT IN (SELECT value FROM json_each(?7))
  GROUP BY value)
SELECT value, in_now AS now, in_before AS before FROM s
WHERE value IN (SELECT value FROM s WHERE in_now > 0 ORDER BY in_now DESC, value LIMIT ?8)
   OR value IN (SELECT value FROM s WHERE in_before > 0 ORDER BY in_before DESC, value LIMIT ?8)
`,
  `
WITH s AS (
  SELECT value,
    SUM(CASE WHEN day >= ?3 AND day < ?4 THEN requests ELSE 0 END) AS in_now,
    SUM(CASE WHEN day >= ?5 AND day < ?6 THEN requests ELSE 0 END) AS in_before
  FROM daily_breakdowns INDEXED BY daily_breakdowns_by_value
  WHERE site = ?1 AND breakdown = ?2 AND other = 0
    AND day >= ?5 AND day < ?4 AND ((day >= ?3 AND day < ?4) OR (day >= ?5 AND day < ?6))
    AND day NOT IN (SELECT value FROM json_each(?7))
  GROUP BY value)
SELECT value, in_now AS now, in_before AS before FROM s
WHERE value IN (SELECT value FROM s WHERE in_now > 0 ORDER BY in_now DESC, value LIMIT ?8)
   OR value IN (SELECT value FROM s WHERE in_before > 0 ORDER BY in_before DESC, value LIMIT ?8)
`,
  `
WITH s AS (
  SELECT value,
    SUM(CASE WHEN day >= ?3 AND day < ?4 THEN requests ELSE 0 END) AS in_now,
    SUM(CASE WHEN day >= ?5 AND day < ?6 THEN requests ELSE 0 END) AS in_before
  FROM daily_breakdowns INDEXED BY daily_breakdowns_read
  WHERE site = ?1 AND breakdown = ?2 AND other = 0
    AND day >= ?5 AND day < ?4 AND ((day >= ?3 AND day < ?4) OR (day >= ?5 AND day < ?6))
    AND day NOT IN (SELECT value FROM json_each(?7))
  GROUP BY value)
SELECT value, in_now AS now, in_before AS before FROM s WHERE value IN (SELECT value FROM json_each(?8))
`,
  `
WITH s AS (
  SELECT value,
    SUM(CASE WHEN day >= ?3 AND day < ?4 THEN requests ELSE 0 END) AS in_now,
    SUM(CASE WHEN day >= ?5 AND day < ?6 THEN requests ELSE 0 END) AS in_before
  FROM daily_breakdowns INDEXED BY daily_breakdowns_by_value
  WHERE site = ?1 AND breakdown = ?2 AND other = 0
    AND day >= ?5 AND day < ?4 AND ((day >= ?3 AND day < ?4) OR (day >= ?5 AND day < ?6))
    AND day NOT IN (SELECT value FROM json_each(?7))
  GROUP BY value)
SELECT value, in_now AS now, in_before AS before FROM s WHERE value IN (SELECT value FROM json_each(?8))
`,
];

function windowSumsSql(byValue: boolean, top: boolean): string {
  return WINDOW_SUMS_SQL[(top ? 0 : 2) + (byValue ? 1 : 0)] ?? "";
}

/** A list of at least this many values is read whole, not cut in the query. */
export const WHOLE_LIST_FROM = 10_000;

/** The order of two strings by their UTF-8 bytes, which is the order of their code points. */
export function compareBytes(x: string, y: string): number {
  if (x === y) return 0;
  const n = Math.min(x.length, y.length);
  for (let i = 0; i < n; i++) {
    let a = x.charCodeAt(i);
    let b = y.charCodeAt(i);
    if (a === b) continue;
    // Surrogates stand for code points above U+FFFF: they sort after U+E000 to U+FFFF.
    if (a >= 0xd800) a += a >= 0xe000 ? -0x800 : 0x2000;
    if (b >= 0xd800) b += b >= 0xe000 ? -0x800 : 0x2000;
    return a - b;
  }
  return x.length - y.length;
}

/** From this many days on, a source is read from the index ordered by value: below it, by day is quicker. */
export const BY_VALUE_FROM_DAYS = 300;

/** The complete status days per bucket: `?1` site, `?2` first day, `?3` day after the last, `?4` key length. */
export const STATUS_DAYS_SQL = `
SELECT substr(day, 1, ?4) AS key, COUNT(*) AS days, MAX(sampled) AS sampled, SUM(total) AS total
FROM daily_days WHERE site = ?1 AND breakdown = 'status' AND day >= ?2 AND day < ?3 AND complete = 1
GROUP BY key
`;

/** The requests per bucket and status class, in one pass over the covering read index (migration 8). */
export const STATUS_SUMS_SQL = `
SELECT substr(b.day, 1, ?4) AS key, substr(b.value, 1, 1) AS class, SUM(b.requests) AS n
FROM daily_days d
JOIN daily_breakdowns b ON b.site = d.site AND b.breakdown = d.breakdown AND b.day = d.day
WHERE d.site = ?1 AND d.breakdown = 'status' AND d.day >= ?2 AND d.day < ?3 AND d.complete = 1
  AND b.other = 0 AND b.value GLOB '[2-5][0-9][0-9]'
GROUP BY key, class
`;

/** The complete status days with their stored totals: `?1` site, `?2` first day, `?3` day after the last. */
export const CHECK_STATUS_DAYS_SQL = `
SELECT day, total FROM daily_days
WHERE site = ?1 AND breakdown = 'status' AND day >= ?2 AND day < ?3 AND complete = 1
ORDER BY day
`;

/**
 * The 5xx requests per complete status day. The value range lets the by-value index (migration 9)
 * be read from `500` on, so only the 5xx rows are visited, not every status of every day.
 */
export const CHECK_5XX_SQL = `
SELECT b.day AS day, SUM(b.requests) AS n
FROM daily_breakdowns b
WHERE b.site = ?1 AND b.breakdown = 'status' AND b.value >= '500' AND b.value < '600'
  AND b.value GLOB '5[0-9][0-9]' AND b.other = 0 AND b.day >= ?2 AND b.day < ?3
  AND EXISTS (SELECT 1 FROM daily_days d WHERE d.site = b.site AND d.breakdown = b.breakdown
              AND d.day = b.day AND d.complete = 1)
GROUP BY b.day
`;

/**
 * The days complete in both the status and the security breakdown, with the requests of the first
 * and the blocked requests of the second, so that a share has one set of days behind both figures.
 * A security day's stored total is the sum of its rule rows (the collector writes it so).
 */
export const CHECK_BLOCKED_SQL = `
SELECT COUNT(*) AS days, COALESCE(SUM(s.total), 0) AS requests, COALESCE(SUM(r.total), 0) AS blocked
FROM daily_days s
JOIN daily_days r ON r.site = s.site AND r.day = s.day AND r.breakdown = 'security_rule' AND r.complete = 1
WHERE s.site = ?1 AND s.breakdown = 'status' AND s.complete = 1 AND s.day >= ?2 AND s.day < ?3
`;

/** The complete days of each watched path per bucket: `?1` site, `?2` first day, `?3` day after the last, `?4` key length. */
export const WATCHED_SERIES_SQL = `
SELECT pattern, substr(day, 1, ?4) AS key, COUNT(*) AS days, MAX(sampled) AS sampled,
  SUM(s2xx + s3xx) AS succeeded, SUM(s4xx + s5xx) AS failed
FROM watched_counts WHERE site = ?1 AND day >= ?2 AND day < ?3 AND complete = 1
GROUP BY pattern, key ORDER BY pattern, key
`;

/** The status classes of each watched path over complete days: `?1` site, `?2` first day, `?3` day after the last. */
export const WATCHED_TOTALS_SQL = `
SELECT pattern, SUM(s2xx) AS s2xx, SUM(s3xx) AS s3xx, SUM(s4xx) AS s4xx, SUM(s5xx) AS s5xx
FROM watched_counts WHERE site = ?1 AND day >= ?2 AND day < ?3 AND complete = 1
GROUP BY pattern ORDER BY pattern
`;

/** The requests of each rule and action over the complete security days: `?1` site, `?2` first day, `?3` day after the last. */
export const SECURITY_ACTIONS_SQL = `
SELECT r.rule AS rule, r.action AS action, SUM(r.requests) AS requests
FROM daily_days d
JOIN security_rules r ON r.site = d.site AND r.day = d.day
WHERE d.site = ?1 AND d.breakdown = 'security_rule' AND d.day >= ?2 AND d.day < ?3 AND d.complete = 1
GROUP BY r.rule, r.action ORDER BY requests DESC, r.rule, r.action
`;

export const WATCHED_PATTERNS_SQL =
  "SELECT DISTINCT pattern FROM watched_counts WHERE site = ?1 ORDER BY pattern";

/** The complete security days per bucket: `?1` site, `?2` first day, `?3` day after the last, `?4` key length. */
export const SECURITY_DAYS_SQL = `
SELECT substr(day, 1, ?4) AS key, COUNT(*) AS days, MAX(sampled) AS sampled
FROM daily_days WHERE site = ?1 AND breakdown = 'security_rule' AND day >= ?2 AND day < ?3 AND complete = 1
GROUP BY key ORDER BY key
`;

/** The requests per bucket and rule (every action added up) over the complete security days. */
export const SECURITY_SUMS_SQL = `
SELECT substr(r.day, 1, ?4) AS key, r.rule AS rule, SUM(r.requests) AS requests
FROM daily_days d
JOIN security_rules r ON r.site = d.site AND r.day = d.day
WHERE d.site = ?1 AND d.breakdown = 'security_rule' AND d.day >= ?2 AND d.day < ?3 AND d.complete = 1
GROUP BY key, r.rule
`;

/** The complete days of a breakdown in a range: `?1` site, `?2` breakdown, `?3` first day, `?4` day after the last. */
export const COMPLETE_DAYS_SQL = `
SELECT day, sampled FROM daily_days
WHERE site = ?1 AND breakdown = ?2 AND day >= ?3 AND day < ?4 AND complete = 1
ORDER BY day
`;

/** One value's count per day, from the index ordered by value: `?5` is the value. */
export const VALUE_DAYS_SQL = `
SELECT day, SUM(requests) AS n FROM daily_breakdowns INDEXED BY daily_breakdowns_by_value
WHERE site = ?1 AND breakdown = ?2 AND value = ?5 AND day >= ?3 AND day < ?4 AND other = 0
GROUP BY day
`;

/** Several values' counts per complete day, from the index ordered by value: `?5` is a JSON list of values. */
export const VALUES_DAYS_SQL = `
SELECT b.value AS value, b.day AS day, SUM(b.requests) AS n
FROM daily_breakdowns b INDEXED BY daily_breakdowns_by_value
WHERE b.site = ?1 AND b.breakdown = ?2 AND b.day >= ?3 AND b.day < ?4 AND b.other = 0
  AND b.value IN (SELECT value FROM json_each(?5))
  AND b.day IN (SELECT day FROM daily_days WHERE site = ?1 AND breakdown = ?2 AND day >= ?3 AND day < ?4 AND complete = 1)
GROUP BY b.value, b.day
`;

/** Whether the site has any stored day of the breakdown, on any date. */
export const HAS_BREAKDOWN_SQL = `SELECT 1 AS found FROM daily_days WHERE breakdown = ?1 AND site = ?2 LIMIT 1`;

/** The stored value for an unknown country; the edge source stores the empty string. */
export const NO_COUNTRY = "(none)";

export const MAX_GAP_RANGES = 20;

type GapSource =
  | { readonly kind: "hourly" }
  | { readonly kind: "days"; readonly breakdown: string }
  | { readonly kind: "watched" }
  | { readonly kind: "zone" };

/** Where each dataset keeps its time series: by dataset name, as the collection module names them. */
export const GAP_SOURCES: Readonly<Record<string, GapSource>> = {
  hourly_totals: { kind: "hourly" },
  daily_paths: { kind: "days", breakdown: "path" },
  daily_countries: { kind: "days", breakdown: "country" },
  daily_statuses: { kind: "days", breakdown: "status" },
  daily_cache: { kind: "days", breakdown: "cache" },
  daily_user_agents: { kind: "days", breakdown: "user_agent" },
  daily_paths_404: { kind: "days", breakdown: "path_404" },
  daily_paths_5xx: { kind: "days", breakdown: "path_5xx" },
  daily_device_types: { kind: "days", breakdown: "device_type" },
  daily_browser_families: { kind: "days", breakdown: "browser_family" },
  security_rules: { kind: "days", breakdown: "security_rule" },
  security_paths: { kind: "days", breakdown: "security_path" },
  browser_totals: { kind: "days", breakdown: "browser_totals" },
  browser_vitals: { kind: "days", breakdown: "browser_vitals" },
  browser_paths: { kind: "days", breakdown: "browser_path" },
  browser_referrers: { kind: "days", breakdown: "browser_referrer" },
  browser_countries: { kind: "days", breakdown: "browser_country" },
  watched_paths: { kind: "watched" },
  zone_daily: { kind: "zone" },
};

/**
 * Two fixed queries for every dataset: `?1` picks the source ('hourly', 'days', 'watched' or
 * 'zone') and `?2` the breakdown of 'days'. The first reads, per scope, the first and last stored
 * unit and how many there are; a scope with as many units as a gapless run would hold needs no more.
 */
const SCOPES_SQL = `
WITH src AS (
  SELECT site AS scope, hour AS unit FROM hourly_totals WHERE ?1 = 'hourly'
  UNION ALL
  SELECT site, day FROM daily_days WHERE ?1 = 'days' AND breakdown = ?2 AND complete = 1
  UNION ALL
  SELECT site || ' ' || pattern, day FROM watched_counts WHERE ?1 = 'watched' AND complete = 1
  UNION ALL
  SELECT 'zone', day FROM zone_daily WHERE ?1 = 'zone' AND complete = 1
)
SELECT scope, MIN(unit) AS first, MAX(unit) AS last, COUNT(*) AS units FROM src GROUP BY scope
`;

/** The same sources for one scope (`?4`): the newest gaps between stored units (`?3` seconds) and their total. */
const GAPS_SQL = `
WITH src AS (
  SELECT hour AS unit FROM hourly_totals WHERE ?1 = 'hourly' AND site = ?4
  UNION ALL
  SELECT day FROM daily_days WHERE ?1 = 'days' AND breakdown = ?2 AND complete = 1 AND site = ?4
  UNION ALL
  SELECT day FROM watched_counts WHERE ?1 = 'watched' AND complete = 1 AND site || ' ' || pattern = ?4
  UNION ALL
  SELECT day FROM zone_daily WHERE ?1 = 'zone' AND complete = 1 AND ?4 = 'zone'
),
u AS (SELECT CAST(strftime('%s', unit) AS INTEGER) AS t FROM src),
g AS (SELECT t AS a, LEAD(t) OVER (ORDER BY t) AS b FROM u),
d AS (SELECT a, b FROM g WHERE b - a > ?3)
SELECT 'gap' AS kind, a, b FROM (SELECT a, b FROM d ORDER BY a DESC LIMIT 20)
UNION ALL
SELECT 'total', COUNT(*), COALESCE(SUM((b - a) / ?3 - 1), 0) FROM d
`;

function sourceOf(source: GapSource): { kind: string; breakdown: string } {
  return { kind: source.kind, breakdown: source.kind === "days" ? source.breakdown : "" };
}

/**
 * Opens the store file the collection module writes, read-only: a write through it fails. The
 * file must exist; this module never creates it and never migrates it.
 */
export function openReadDatabase(dataDir: string): Database {
  const db = new Database(join(dataDir, STORE_FILE), { readonly: true });
  // A function call, not an assignment: it changes the connection, not the file.
  db.exec("PRAGMA busy_timeout(2000)");
  return db;
}

/** The most run log lines one read returns: 30 days of hourly runs of every dataset fit many times over. */
export const MAX_RUN_ROWS = 50_000;

/** The queries the pages need, over `openReadDatabase`. */
export function openReadStore(dataDir: string): ReportingStore {
  const db = openReadDatabase(dataDir);

  return {
    lastSuccessfulRun(dataset) {
      const row = db
        .query(
          "SELECT ended_at FROM run_log WHERE dataset = ? AND outcome = 'ok' ORDER BY id DESC LIMIT 1",
        )
        .get(dataset) as { ended_at: string } | null;
      return row === null ? null : row.ended_at;
    },

    runSummary(dataset) {
      const latest = (outcome: string) =>
        db
          .query(
            "SELECT ended_at, reason FROM run_log WHERE dataset = ? AND outcome = ? ORDER BY id DESC LIMIT 1",
          )
          .get(dataset, outcome) as { ended_at: string; reason: string | null } | null;
      const ok = latest("ok");
      const failed = latest("failed");
      return {
        lastSuccess: ok === null ? null : { endedAt: ok.ended_at, unavailable: ok.reason },
        lastFailure: failed === null ? null : { endedAt: failed.ended_at, reason: failed.reason },
      };
    },

    runsSince(since) {
      const top = db.query("SELECT MAX(id) AS v FROM run_log").get() as { v: number | null };
      if (top.v === null) return [];
      // Ids grow with time: find the first line at or after `since` by halving, not by scanning.
      const endedFrom = db.query("SELECT ended_at FROM run_log WHERE id >= ? ORDER BY id LIMIT 1");
      let low = 1;
      let high = top.v + 1;
      while (low < high) {
        const mid = Math.floor((low + high) / 2);
        const row = endedFrom.get(mid) as { ended_at: string } | null;
        if (row === null || row.ended_at >= since) high = mid;
        else low = mid + 1;
      }
      const rows = db
        .query(
          "SELECT dataset, started_at, ended_at, outcome, reason FROM run_log WHERE id >= ? ORDER BY id DESC LIMIT ?",
        )
        .all(low, MAX_RUN_ROWS) as {
        dataset: string;
        started_at: string;
        ended_at: string;
        outcome: string;
        reason: string | null;
      }[];
      // The newest lines are kept when there are too many; they are returned oldest first.
      return rows.reverse().map((r) => ({
        dataset: r.dataset,
        startedAt: r.started_at,
        endedAt: r.ended_at,
        outcome: r.outcome,
        reason: r.reason,
      }));
    },

    storeSize() {
      try {
        return statSync(join(dataDir, STORE_FILE)).size;
      } catch {
        return null;
      }
    },

    gaps(dataset, now, configured = []) {
      const source = Object.hasOwn(GAP_SOURCES, dataset) ? GAP_SOURCES[dataset] : undefined;
      if (source === undefined) return null;
      const hourly = source.kind === "hourly";
      const stepSeconds = (hourly ? HOUR_MS : DAY_MS) / 1000;
      const seconds = (unit: string) => Math.floor(Date.parse(unit) / 1000);
      const format = (t: number) =>
        hourly ? hourIso(new Date(t * 1000)) : dayIso(new Date(t * 1000));
      // The newest unit that must be stored is the one before the end of what is due (see `dueEnd`).
      const lastDue = (dueEnd(now, hourly ? "hour" : "day").getTime() - stepSeconds * 1000) / 1000;

      const own = sourceOf(source);
      const scopes = db.query(SCOPES_SQL).all(own.kind, own.breakdown) as {
        scope: string;
        first: string;
        last: string;
        units: number;
      }[];
      const found: GapRange[] = [];
      let missing = 0;
      let ranges = 0;
      for (const scope of scopes) {
        const first = seconds(scope.first);
        const last = seconds(scope.last);
        if (scope.units < (last - first) / stepSeconds + 1) {
          const rows = db
            .query(GAPS_SQL)
            .all(own.kind, own.breakdown, stepSeconds, scope.scope) as {
            kind: "gap" | "total";
            a: number;
            b: number;
          }[];
          for (const r of rows) {
            if (r.kind === "total") {
              ranges += r.a;
              missing += r.b;
            } else {
              found.push({
                scope: scope.scope,
                from: format(r.a + stepSeconds),
                to: format(r.b - stepSeconds),
                count: (r.b - r.a) / stepSeconds - 1,
              });
            }
          }
        }
        if (last < lastDue) {
          const count = (lastDue - last) / stepSeconds;
          missing += count;
          ranges += 1;
          found.push({
            scope: scope.scope,
            from: format(last + stepSeconds),
            to: format(lastDue),
            count,
          });
        }
      }
      // The newest ranges are the ones that can still be acted on.
      found.sort((x, y) => (x.from < y.from ? 1 : x.from > y.from ? -1 : 0));
      const stored = new Set(scopes.map((r) => r.scope));
      return {
        missing,
        ranges,
        shown: found.slice(0, MAX_GAP_RANGES),
        unit: hourly ? "hour" : "day",
        empty: configured.filter((scope) => !stored.has(scope)),
      };
    },

    hourlySeries(site, from, to, keyLength) {
      return db.query(SERIES_SQL).all(site, hourIso(from), hourIso(to), keyLength) as SeriesRow[];
    },

    cacheSeries(site, from, to, keyLength) {
      return db
        .query(CACHE_SERIES_SQL)
        .all(site, hourIso(from), hourIso(to), keyLength) as CacheRow[];
    },

    vitalsDays(site, from, to) {
      const rows = db.query(VITALS_SQL).all(site, from, to) as (Omit<VitalsDay, "sampled"> & {
        sampled: number;
      })[];
      return rows.map((r) => ({ ...r, sampled: r.sampled === 1 }));
    },

    hourlyTotal(site, from, to) {
      const row = db.query(TOTAL_SQL).get(site, hourIso(from), hourIso(to)) as {
        n: number;
        visits: number;
        pageViews: number;
        requests: number;
        bytes: number;
      };
      return row.n === 0
        ? null
        : {
            hours: row.n,
            visits: row.visits,
            pageViews: row.pageViews,
            requests: row.requests,
            bytes: row.bytes,
          };
    },

    firstMissingHour(site, from, to) {
      // Within a short span, hour by hour; over whole days, by the day's count first.
      const within = (start: string, end: string): string | null => {
        if (start >= end) return null;
        if (db.query(HOUR_PRESENT_SQL).get(site, start) === null) return start;
        const row = db.query(FIRST_MISSING_AFTER_SQL).get(site, start, end) as {
          next: string;
        } | null;
        return row === null ? null : row.next;
      };
      const [start, end] = [hourIso(from), hourIso(to)];
      const dayStart = new Date(Math.ceil(from.getTime() / DAY_MS) * DAY_MS);
      const dayEnd = new Date(Math.floor(to.getTime() / DAY_MS) * DAY_MS);
      if (dayStart.getTime() >= dayEnd.getTime()) return within(start, end);
      const [wholeFrom, wholeTo] = [hourIso(dayStart), hourIso(dayEnd)];
      const head = within(start, wholeFrom);
      if (head !== null) return head;
      // The first whole day that is absent or holds fewer than 24 hours.
      const counts = db.query(DAY_COUNTS_SQL).all(site, wholeFrom, wholeTo) as {
        day: string;
        n: number;
      }[];
      let expected = dayStart.getTime();
      for (const c of counts) {
        if (Date.parse(`${c.day}T00:00:00Z`) !== expected || c.n < 24) break;
        expected += DAY_MS;
      }
      if (expected < dayEnd.getTime()) {
        return within(hourIso(new Date(expected)), hourIso(new Date(expected + DAY_MS)));
      }
      return within(wholeTo, end);
    },

    earliestHour(site) {
      const row = db.query("SELECT MIN(hour) AS v FROM hourly_totals WHERE site = ?").get(site) as {
        v: string | null;
      };
      return row.v;
    },

    earliestZoneDay() {
      const row = db.query("SELECT MIN(day) AS v FROM zone_daily WHERE complete = 1").get() as {
        v: string | null;
      };
      return row.v;
    },

    zoneSeries(from, to) {
      return db
        .query(
          `SELECT day, requests, page_views AS pageViews, uniques FROM zone_daily
           WHERE complete = 1 AND day >= ?1 AND day < ?2 ORDER BY day`,
        )
        .all(from, to) as ZoneRow[];
    },

    estimateDays(site, from, to) {
      const last = dayIso(new Date(to.getTime() - 1));
      const rows = db.query(ESTIMATE_SQL).all(site, dayIso(from), last) as { day: string }[];
      return rows.map((r) => r.day);
    },

    breakdown(site, from, to, spec) {
      const daysOf = (name: string | null) => {
        if (name === null) return { complete: 0, sampled: false, total: 0 };
        const r = db.query(SOURCE_DAYS_SQL).get(site, name, from, to) as {
          complete: number;
          sampled: number;
          total: number;
        };
        return { complete: r.complete, sampled: r.sampled === 1, total: r.total };
      };
      const edgeDays = daysOf(spec.edge);
      const browserDays = daysOf(spec.browser);
      const edge = { complete: edgeDays.complete, sampled: edgeDays.sampled };
      const browser = { complete: browserDays.complete, sampled: browserDays.sampled };
      const hasEdge = spec.edge !== null && edge.complete > 0;
      const hasBrowser = spec.browser !== null && browser.complete > 0;
      // The source that ranks the values: the one the spec names, or the other when that has none.
      const ranking = rankingSource(spec, edge, browser);
      if (ranking === null) return { edge, browser, rows: [], other: null };

      const spanDays = (Date.parse(to) - Date.parse(from)) / DAY_MS;
      const skipped = (name: string) =>
        (db.query(INCOMPLETE_DAYS_SQL).all(site, name, from, to) as { day: string }[]).map(
          (r) => r.day,
        );
      // A value is counted under its shown name: the stored "" of a country shows as (none).
      const counts = (name: string, found: { value: string; n: number }[]) => {
        const map = new Map<string, number>();
        for (const r of found) {
          const value = name === "country" && r.value === "" ? NO_COUNTRY : r.value;
          map.set(value, (map.get(value) ?? 0) + r.n);
        }
        return map;
      };

      const skippedRanking = skipped(ranking);
      // A country list is cut after (none) is merged with the empty value, so it is read whole;
      // so is a list with no practical limit, which is sorted below.
      const whole = ranking === "country" || spec.limit >= WHOLE_LIST_FROM;
      const skipping = skippedRanking.length > 0;
      const topSql = topValuesSql(spanDays >= BY_VALUE_FROM_DAYS, !whole, skipping);
      // The statement holds only the parameters it uses, up to its last.
      const topArgs: (string | number | null)[] = [site, ranking, from, to];
      if (skipping || !whole) topArgs.push(skipping ? JSON.stringify(skippedRanking) : null);
      if (!whole) topArgs.push(spec.limit);
      const ranked = counts(
        ranking,
        db.query(topSql).all(...topArgs) as { value: string; n: number }[],
      );
      const values = [...ranked]
        .sort((x, y) => y[1] - x[1] || compareBytes(x[0], y[0]))
        .slice(0, spec.limit)
        .map(([value]) => value);
      // R32: where the browser ranks but holds fewer values than the list, the most-viewed edge
      // values not yet listed fill the remaining rows. The edge's top `limit` values hold at least
      // that many that are not listed yet.
      if (ranking === spec.browser && hasEdge && spec.edge !== null && values.length < spec.limit) {
        const edgeName = spec.edge;
        const skippedEdge = skipped(edgeName);
        const edgeWhole = edgeName === "country" || spec.limit >= WHOLE_LIST_FROM;
        const edgeSkipping = skippedEdge.length > 0;
        const edgeArgs: (string | number | null)[] = [site, edgeName, from, to];
        if (edgeSkipping || !edgeWhole)
          edgeArgs.push(edgeSkipping ? JSON.stringify(skippedEdge) : null);
        if (!edgeWhole) edgeArgs.push(spec.limit);
        const edgeTop = counts(
          edgeName,
          db
            .query(topValuesSql(spanDays >= BY_VALUE_FROM_DAYS, !edgeWhole, edgeSkipping))
            .all(...edgeArgs) as { value: string; n: number }[],
        );
        const listed = new Set(values);
        for (const [value] of [...edgeTop].sort(
          (x, y) => y[1] - x[1] || compareBytes(x[0], y[0]),
        )) {
          if (values.length >= spec.limit) break;
          if (!listed.has(value)) values.push(value);
        }
      }

      // Per source: its count of each of those values, and what they leave out of its total. The
      // total is the sum of the stored day totals: a day's total is its values and its "other" row.
      const source = (name: string | null, has: boolean, total: number) => {
        if (name === null || !has) return null;
        let own = ranked;
        if (name !== ranking) {
          const skip = JSON.stringify(skipped(name));
          const stored =
            name === "country" && values.includes(NO_COUNTRY) ? [...values, ""] : values;
          own = counts(
            name,
            db.query(SOURCE_VALUES_SQL).all(site, name, from, to, skip, JSON.stringify(stored)) as {
              value: string;
              n: number;
            }[],
          );
        }
        let shown = 0;
        for (const value of values) shown += own.get(value) ?? 0;
        return { own, left: total - shown };
      };
      const edgeSource = source(spec.edge, hasEdge, edgeDays.total);
      const browserSource = source(spec.browser, hasBrowser, browserDays.total);
      const rows = values.map((value) => ({
        value,
        edge: edgeSource === null ? null : (edgeSource.own.get(value) ?? null),
        browser: browserSource === null ? null : (browserSource.own.get(value) ?? null),
      }));
      const otherEdge = edgeSource === null ? null : edgeSource.left;
      const otherBrowser = browserSource === null ? null : browserSource.left;
      const none = (otherEdge ?? 0) <= 0 && (otherBrowser ?? 0) <= 0;
      return {
        edge,
        browser,
        rows,
        other: none ? null : { edge: otherEdge, browser: otherBrowser },
      };
    },

    statusSeries(site, from, to, keyLength) {
      const days = db.query(STATUS_DAYS_SQL).all(site, from, to, keyLength) as {
        key: string;
        days: number;
        sampled: number;
        total: number;
      }[];
      const rows = new Map<string, { -readonly [K in keyof StatusRow]: StatusRow[K] }>(
        days.map((d) => [
          d.key,
          {
            key: d.key,
            days: d.days,
            sampled: d.sampled === 1,
            s2xx: 0,
            s3xx: 0,
            s4xx: 0,
            s5xx: 0,
            sOther: d.total,
          },
        ]),
      );
      const sums = db.query(STATUS_SUMS_SQL).all(site, from, to, keyLength) as {
        key: string;
        class: string;
        n: number;
      }[];
      for (const r of sums) {
        const row = rows.get(r.key);
        if (row === undefined) continue;
        if (r.class === "2") row.s2xx += r.n;
        else if (r.class === "3") row.s3xx += r.n;
        else if (r.class === "4") row.s4xx += r.n;
        else if (r.class === "5") row.s5xx += r.n;
        row.sOther -= r.n;
      }
      // The day's stored total is the whole; what the four classes hold is taken out of it.
      for (const row of rows.values()) row.sOther = Math.max(0, row.sOther);
      return [...rows.values()].sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
    },

    checkFigures(site, from, to) {
      const totals = db.query(CHECK_STATUS_DAYS_SQL).all(site, from, to) as {
        day: string;
        total: number;
      }[];
      const errors = new Map(
        (db.query(CHECK_5XX_SQL).all(site, from, to) as { day: string; n: number }[]).map((r) => [
          r.day,
          r.n,
        ]),
      );
      const shared = db.query(CHECK_BLOCKED_SQL).get(site, from, to) as {
        days: number;
        requests: number;
        blocked: number;
      };
      return {
        days: totals.map((d) => ({
          day: d.day,
          requests: d.total,
          serverErrors: errors.get(d.day) ?? 0,
        })),
        blocked: shared.days === 0 ? null : { requests: shared.requests, blocked: shared.blocked },
      };
    },

    securityRuleSeries(site, from, to, keyLength) {
      const days = db.query(SECURITY_DAYS_SQL).all(site, from, to, keyLength) as {
        key: string;
        days: number;
        sampled: number;
      }[];
      const counts = db.query(SECURITY_SUMS_SQL).all(site, from, to, keyLength) as {
        key: string;
        rule: string;
        requests: number;
      }[];
      return {
        buckets: days.map((d) => ({ key: d.key, days: d.days, sampled: d.sampled === 1 })),
        counts,
      };
    },

    watchedSeries(site, from, to, keyLength) {
      const found = db.query(WATCHED_SERIES_SQL).all(site, from, to, keyLength) as {
        pattern: string;
        key: string;
        days: number;
        sampled: number;
        succeeded: number;
        failed: number;
      }[];
      return found.map((r) => ({ ...r, sampled: r.sampled === 1 }));
    },

    watchedTotals(site, from, to) {
      return db.query(WATCHED_TOTALS_SQL).all(site, from, to) as WatchedTotal[];
    },

    securityActionTotals(site, from, to) {
      return db.query(SECURITY_ACTIONS_SQL).all(site, from, to) as RuleActionTotal[];
    },

    watchedPatterns(site) {
      return (db.query(WATCHED_PATTERNS_SQL).all(site) as { pattern: string }[]).map(
        (r) => r.pattern,
      );
    },

    hasBreakdown(site, name) {
      return db.query(HAS_BREAKDOWN_SQL).get(name, site) !== null;
    },

    valueDays(site, name, value, from, to) {
      const days = db.query(COMPLETE_DAYS_SQL).all(site, name, from, to) as {
        day: string;
        sampled: number;
      }[];
      if (days.length === 0) return [];
      const counts = new Map(
        (
          db.query(VALUE_DAYS_SQL).all(site, name, from, to, value) as { day: string; n: number }[]
        ).map((r) => [r.day, r.n]),
      );
      return days.map((d) => ({
        day: d.day,
        sampled: d.sampled === 1,
        n: counts.get(d.day) ?? null,
      }));
    },

    valueDaysMany(site, name, values, from, to) {
      const found = new Map<string, Map<string, number>>();
      if (values.length === 0) return found;
      const rows = db.query(VALUES_DAYS_SQL).all(site, name, from, to, JSON.stringify(values)) as {
        value: string;
        day: string;
        n: number;
      }[];
      for (const r of rows) {
        const days = found.get(r.value);
        if (days === undefined) found.set(r.value, new Map([[r.day, r.n]]));
        else days.set(r.day, r.n);
      }
      return found;
    },

    sourceDays(site, name, from, to) {
      const r = db.query(SOURCE_DAYS_SQL).get(site, name, from, to) as {
        complete: number;
        sampled: number;
      };
      return { complete: r.complete, sampled: r.sampled === 1 };
    },

    completeDays(site, name, from, to) {
      return (
        db.query(COMPLETE_DAYS_SQL).all(site, name, from, to) as { day: string; sampled: number }[]
      ).map((r) => ({ day: r.day, sampled: r.sampled === 1 }));
    },

    windowSums(site, name, w, skip, pick) {
      // A long span is read from the index ordered by value, a short one by day (see BY_VALUE_FROM_DAYS).
      const byValue = (Date.parse(w.to) - Date.parse(w.beforeFrom)) / DAY_MS >= BY_VALUE_FROM_DAYS;
      const sql = windowSumsSql(byValue, "limit" in pick);
      const last = "limit" in pick ? pick.limit : JSON.stringify(pick.values);
      return db
        .query(sql)
        .all(
          site,
          name,
          w.from,
          w.to,
          w.beforeFrom,
          w.beforeTo,
          JSON.stringify(skip),
          last,
        ) as WindowSum[];
    },

    close() {
      db.close();
    },
  };
}
