// The change of each path's page views against the preceding range (R62, R32). The figure
// compared is the one the Pages list is ranked by; both sums cover the same number of whole days:
// the days of the range that are due, and as many from the start of the preceding range. The sums
// are made in the database; only the top lists and the candidates are read. Only reads.
import { dayIso } from "../collection/store";
import { DAY_MS } from "../collection/window";
import type { ResolvedRange } from "./range";
import {
  type BreakdownSpec,
  compareBytes,
  type ReportingStore,
  rankingSource,
  type SourceDays,
} from "./read-store";
import { changeText, markChange } from "./series";

/** Rows of the overview section. */
export const SHOWN_CHANGES = 3;

export interface PathSum {
  readonly path: string;
  /** Page views in the range, over the days that are due. */
  readonly now: number;
  /** Page views over as many days from the start of the preceding range. */
  readonly before: number;
}

/** What one site's comparison rests on. */
export interface SiteComparison {
  /** The stored list that ranks the Pages list, and so the figure compared. */
  readonly source: string;
  readonly due: number;
  /** The window of the range: `YYYY-MM-DD`, `to` not included. */
  readonly from: string;
  readonly to: string;
  readonly now: SourceDays;
  readonly before: SourceDays;
  /** The window of the preceding range. */
  readonly beforeFrom: string;
  readonly beforeTo: string;
}

/** R41: either sum holds a sampled day. */
export function estimateOf(c: SiteComparison): boolean {
  return c.now.sampled || c.before.sampled;
}

/** R41: either sum leaves out days that are due. */
export function partialOf(c: SiteComparison): boolean {
  return c.now.complete < c.due || c.before.complete < c.due;
}

/** The change of a path as text; a path with no earlier page views is "new", not a percentage. */
export function pathChangeText(now: number, before: number): string {
  if (before === 0) return now === 0 ? "n/a" : "new";
  return changeText(now, before);
}

/** The text with its R41 marks, when it is a percentage. */
export function markedChange(c: SiteComparison, now: number, before: number): string {
  return markChange(pathChangeText(now, before), estimateOf(c), partialOf(c));
}

/** The whole UTC days a range adds up: `to` is not included. */
export interface DayWindow {
  readonly from: string;
  readonly to: string;
  readonly due: number;
}

export type Comparison = SiteComparison | "no-preceding" | "no-earlier" | "no-data";

/**
 * The comparison of the list the Pages tab shows, or why there is none: `no-preceding` for a range
 * with no preceding range, `no-earlier` when the preceding range holds no complete day of the
 * ranking source, `no-data` when no day is due or the range holds none.
 */
export function compareSite(
  store: ReportingStore,
  site: string,
  range: ResolvedRange,
  spec: BreakdownSpec,
  window: DayWindow,
): Comparison {
  if (range.previous === null) return "no-preceding";
  if (window.due === 0) return "no-data";
  const beforeFrom = dayIso(range.previous.start);
  const beforeTo = dayIso(new Date(Date.parse(`${beforeFrom}T00:00:00Z`) + window.due * DAY_MS));
  const empty: SourceDays = { complete: 0, sampled: false };
  const edge =
    spec.edge === null ? empty : store.sourceDays(site, spec.edge, window.from, window.to);
  const browser =
    spec.browser === null ? empty : store.sourceDays(site, spec.browser, window.from, window.to);
  const source = rankingSource(spec, edge, browser);
  if (source === null) return "no-data";
  const before = store.sourceDays(site, source, beforeFrom, beforeTo);
  if (before.complete === 0) return "no-earlier";
  return {
    source,
    due: window.due,
    from: window.from,
    to: window.to,
    now: source === spec.edge ? edge : browser,
    before,
    beforeFrom,
    beforeTo,
  };
}

/**
 * The paths in the top list of either range, each with its sums in both. A path in one list only
 * is looked up in the other range's stored rows and is zero where it has none.
 */
export function candidates(
  store: ReportingStore,
  site: string,
  c: SiteComparison,
  limit: number,
): PathSum[] {
  const nowMap = new Map(
    store.topValues(site, c.source, c.from, c.to, limit).map((r) => [r.value, r.n]),
  );
  const beforeMap = new Map(
    store.topValues(site, c.source, c.beforeFrom, c.beforeTo, limit).map((r) => [r.value, r.n]),
  );
  const absent = (have: ReadonlyMap<string, number>, other: ReadonlyMap<string, number>) =>
    [...other.keys()].filter((value) => !have.has(value));
  const [lackNow, lackBefore] = [absent(nowMap, beforeMap), absent(beforeMap, nowMap)];
  for (const r of store.valueSums(site, c.source, lackNow, c.from, c.to)) nowMap.set(r.value, r.n);
  for (const r of store.valueSums(site, c.source, lackBefore, c.beforeFrom, c.beforeTo)) {
    beforeMap.set(r.value, r.n);
  }
  return [...new Set([...nowMap.keys(), ...beforeMap.keys()])].map((path) => ({
    path,
    now: nowMap.get(path) ?? 0,
    before: beforeMap.get(path) ?? 0,
  }));
}

/**
 * R62: the paths whose page views changed most, over all sites: the largest absolute difference
 * first, ties by the larger figure in the range, then site, then path. A path that did not change
 * is not listed.
 */
export function largestChanges<T extends PathSum & { readonly site: string }>(
  entries: readonly T[],
  count: number,
): T[] {
  return entries
    .filter((e) => e.now !== e.before)
    .sort(
      (a, b) =>
        Math.abs(b.now - b.before) - Math.abs(a.now - a.before) ||
        b.now - a.now ||
        compareBytes(a.site, b.site) ||
        compareBytes(a.path, b.path),
    )
    .slice(0, count);
}
