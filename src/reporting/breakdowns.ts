// What the lists of a site page share: the stored lists behind the Pages list, the notes for a view the plan lacks, the names a value is shown by and the whole days a list adds up (R32 to R34, R39 to R42, R52).

import { isPlanRefusal } from "../collection/limits";
import { dayIso } from "../collection/store";
import { DAY_MS } from "../collection/window";
import { splitCode } from "../errors/reason";
import { wholeDayEnd } from "./due";
import type { ResolvedRange } from "./range";
import type { BreakdownSpec, ReportingStore } from "./read-store";
import { NOT_LISTED } from "./series";

export { NOT_LISTED };

/** R32 to R34: each list shows this many rows before "other". */
export const TOP_LIMIT = 50;

export const UNAVAILABLE_NOTE = "The plan does not provide this view for this site.";
export const NO_DATA_NOTE = "No data is stored for this range.";

/** The stored lists the Pages list is built from, and the one that ranks it. */
export const PAGES_SPEC: BreakdownSpec = {
  edge: "path",
  browser: "browser_path",
  rank: "browser",
  limit: TOP_LIMIT,
};

export const NO_PRECEDING = "no preceding range";

/**
 * R42: whether a successful run recorded the site as unavailable. The run log keeps the notes of
 * one run joined with "; ", each starting with the site.
 */
export function isUnavailable(reason: string | null, site: string): boolean {
  if (reason === null) return false;
  const note = `${site}: unavailable (`;
  const text = splitCode(reason).text;
  return text.startsWith(note) || text.includes(`; ${note}`);
}

/**
 * R42: whether the plan does not provide a dataset for the site. A browser dataset says so in a
 * successful run's note. An edge dataset is a failed run whose reason is a limits refusal, newer
 * than any successful run; the caller has already found no complete day stored.
 */
export function datasetUnavailable(
  store: ReportingStore,
  dataset: string,
  site: string,
  edge: boolean,
): boolean {
  const runs = store.runSummary(dataset);
  if (isUnavailable(runs.lastSuccess?.unavailable ?? null, site)) return true;
  const failure = runs.lastFailure;
  if (!edge || failure === null || !isPlanRefusal(failure.reason)) return false;
  return runs.lastSuccess === null || failure.endedAt >= runs.lastSuccess.endedAt;
}

const REGION_NAMES = (() => {
  try {
    return new Intl.DisplayNames(["en"], { type: "region", fallback: "none" });
  } catch {
    return null;
  }
})();

/** R109: a two-letter code shown by its English name when the runtime knows one, else as itself. */
export function countryName(value: string): string {
  if (!/^[A-Za-z]{2}$/.test(value)) return value;
  try {
    return REGION_NAMES?.of(value.toUpperCase()) ?? value;
  } catch {
    return value;
  }
}

/**
 * R110: a referrer as a host: the scheme, the credentials, the port, the path, the query and the
 * fragment of a stored address are left off. A value that holds no host is shown as it is.
 */
export function referrerHost(value: string): string {
  const authority = value.replace(/^[a-z][a-z0-9+.-]*:\/\//i, "").split(/[/?#]/, 1)[0] ?? "";
  const host = authority.slice(authority.lastIndexOf("@") + 1).replace(/:\d*$/, "");
  // Anything that is not a host name or an address is junk, and is shown as stored.
  return /^(?:[\p{L}\p{N}][\p{L}\p{N}.-]*|\[[0-9a-f:.]+\])$/iu.test(host) ? host : value;
}

/** The label shown for a stored value: the empty referrer and the site's own host get words. */
export function displayValue(view: string, value: string, site: string): string {
  if (view === "referrers") {
    if (value === "(none)") return "direct";
    const host = referrerHost(value);
    if (host.toLowerCase() === site.toLowerCase()) return "internal";
    return host;
  }
  if (view === "countries") return value === "(none)" ? "unknown" : countryName(value);
  return value;
}

/**
 * The whole UTC days the lists add up (`YYYY-MM-DD`, `to` not included): from the first day of the
 * range up to yesterday, and how many that is (R333, R338). Today is never one of them; a day not stored
 * yet is counted here and left out of a list as incomplete.
 */
export function dayWindow(
  range: ResolvedRange,
  now: Date,
): { from: string; to: string; due: number } {
  // A range that starts inside a day (the last 24 hours) has no whole day before the next one.
  const first = new Date(Math.ceil(range.start.getTime() / DAY_MS) * DAY_MS);
  const from = dayIso(first);
  const afterRange = Date.parse(`${dayIso(new Date(range.end.getTime() - 1))}T00:00:00Z`) + DAY_MS;
  const stop = Math.min(afterRange, wholeDayEnd(now).getTime());
  const due = Math.max(0, (stop - Date.parse(`${from}T00:00:00Z`)) / DAY_MS);
  return { from, to: dayIso(new Date(Math.max(stop, Date.parse(`${from}T00:00:00Z`)))), due };
}
