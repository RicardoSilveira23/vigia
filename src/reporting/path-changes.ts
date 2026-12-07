// The change of each path's page views against the preceding range (R62, R32). The figure
// compared is the one the Pages list is ranked by. Day k of the range's due days is paired with day
// k from the start of the preceding range, and both sums cover only the pairs in which both days
// are complete, so the two sums cover the same number of complete days. The sums are made in the
// database; only the candidates are read. Only reads.
import { dayIso } from "../collection/store";
import { DAY_MS } from "../collection/window";
import { renderChange } from "./change-mark";
import type { SafeHtml } from "./escape";
import {
  type BreakdownSpec,
  compareBytes,
  type ReportingStore,
  rankingSource,
  type SourceDays,
  type WindowPair,
} from "./read-store";
import { type ChangeValue, changeText, changeValue } from "./series";

/** Rows of the overview section. */
export const SHOWN_CHANGES = 5;

export interface PathSum {
  readonly path: string;
  /** Page views in the range, over the paired days. */
  readonly now: number;
  /** Page views over the days they are paired with, from the start of the preceding range. */
  readonly before: number;
}

/** The whole UTC days a range adds up: `to` is not included. */
export interface DayWindow {
  readonly from: string;
  readonly to: string;
  readonly due: number;
}

/** What one site's comparison rests on. */
export interface SiteComparison extends WindowPair {
  /** The stored list that ranks the Pages list, and so the figure compared. */
  readonly source: string;
  readonly due: number;
  /** The days whose pair is not complete, in either window: left out of every sum. */
  readonly skip: readonly string[];
  /** The days of the range that have a complete pair. */
  readonly pairs: number;
  /** R41: a paired day, on either side, was built from sampled rows. */
  readonly sampled: boolean;
  /** R41: a paired day of the range itself was built from sampled rows. */
  readonly sampledNow: boolean;
}

/** R41: either sum holds a sampled day. */
export function estimateOf(c: SiteComparison): boolean {
  return c.sampled;
}

/** R41: some day that is due has no complete pair, so the sums leave it out. */
export function partialOf(c: SiteComparison): boolean {
  return c.pairs < c.due;
}

/** The change of a path; a path with no earlier page views is "new", not a percentage. */
export function pathChangeValue(now: number, before: number): ChangeValue {
  if (before === 0) return now === 0 ? "n/a" : "new";
  return changeValue(now, before);
}

/** The change of a path as text. */
export function pathChangeText(now: number, before: number): string {
  const value = pathChangeValue(now, before);
  return typeof value === "string" ? value : changeText(now, before);
}

/** The change of a path as the change part, with its R41 marks. */
export function markedChange(
  c: SiteComparison,
  now: number,
  before: number,
  figurePartial = false,
): SafeHtml {
  return renderChange(pathChangeValue(now, before), {
    estimate: estimateOf(c),
    partial: partialOf(c),
    figurePartial,
  });
}

export type Comparison = SiteComparison | "no-preceding" | "no-earlier" | "no-data";

function addDays(day: string, days: number): string {
  return dayIso(new Date(Date.parse(`${day}T00:00:00Z`) + days * DAY_MS));
}

/**
 * The comparison of the list the Pages tab shows, or why there is none: `no-preceding` for a range
 * with no preceding range, `no-data` when no day is due or the range holds no complete day of the
 * ranking source, `no-earlier` when no day of the range has a complete pair in the preceding one.
 */
export function compareSite(
  store: ReportingStore,
  site: string,
  range: ResolvedRangeLike,
  spec: BreakdownSpec,
  window: DayWindow,
): Comparison {
  if (range.previous === null) return "no-preceding";
  if (window.due === 0) return "no-data";
  const beforeFrom = dayIso(range.previous.start);
  const beforeTo = addDays(beforeFrom, window.due);
  const empty: SourceDays = { complete: 0, sampled: false };
  const edge =
    spec.edge === null ? empty : store.sourceDays(site, spec.edge, window.from, window.to);
  const browser =
    spec.browser === null ? empty : store.sourceDays(site, spec.browser, window.from, window.to);
  const source = rankingSource(spec, edge, browser);
  if (source === null) return "no-data";
  const now = new Map(
    store.completeDays(site, source, window.from, window.to).map((d) => [d.day, d.sampled]),
  );
  const before = new Map(
    store.completeDays(site, source, beforeFrom, beforeTo).map((d) => [d.day, d.sampled]),
  );
  const skip: string[] = [];
  let pairs = 0;
  let sampled = false;
  let sampledNow = false;
  for (let k = 0; k < window.due; k++) {
    const [a, b] = [addDays(window.from, k), addDays(beforeFrom, k)];
    const [x, y] = [now.get(a), before.get(b)];
    if (x === undefined || y === undefined) {
      skip.push(a, b);
      continue;
    }
    pairs++;
    sampled ||= x || y;
    sampledNow ||= x;
  }
  if (pairs === 0) return "no-earlier";
  return {
    source,
    due: window.due,
    from: window.from,
    to: window.to,
    beforeFrom,
    beforeTo,
    skip,
    pairs,
    sampled,
    sampledNow,
  };
}

/** What `compareSite` needs of a resolved range. */
interface ResolvedRangeLike {
  readonly previous: { readonly start: Date } | null;
}

/** The paths in the top list of either range, each with its sums over the paired days. */
export function candidates(
  store: ReportingStore,
  site: string,
  c: SiteComparison,
  limit: number,
): PathSum[] {
  return store
    .windowSums(site, c.source, c, c.skip, { limit })
    .map((r) => ({ path: r.value, now: r.now, before: r.before }));
}

/** The sums of the given paths over the paired days; a path with no stored row is zero. */
export function sumsOf(
  store: ReportingStore,
  site: string,
  c: SiteComparison,
  paths: readonly string[],
): Map<string, PathSum> {
  const found = store.windowSums(site, c.source, c, c.skip, { values: paths });
  return new Map(found.map((r) => [r.value, { path: r.value, now: r.now, before: r.before }]));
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
