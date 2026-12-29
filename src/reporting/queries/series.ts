// Bars, totals, the busiest bar and the change of one series. Pure: figures in, plain data out.

import type { DayFigures, Figures } from "../../store";
import { changePercent, type Range } from "../dates";

/** One bar. Null figures mean the bar holds no counted day (R43): never shown as 0 (I5). */
export interface Bar {
  /** `YYYY-MM-DD` for a day, `YYYY-MM` for a month. */
  readonly key: string;
  readonly from: string;
  readonly to: string;
  readonly visits: number | null;
  readonly pageViews: number | null;
  /** The running day or month: named "so far" (R59). */
  readonly soFar: boolean;
}

/** Visits for each bar of a range, oldest first; null for a bar without a counted day (R535). */
export type BarVisits = readonly (number | null)[];

/** What the words of a change are made from, for one site or several (R510 to R513). */
export interface Changed {
  /**
   * Visits of the equal spans the change compares: in the range, without its running hour, and in
   * the range before (R403), over the sites whose range before was counted whole. Both null when no
   * site has one (R404, R405).
   */
  readonly comparedVisits: number | null;
  readonly previousVisits: number | null;
  /** The visits over the range of the sites without a change: added up, not subtracted (R513). */
  readonly newVisits: number;
  /** The first counted day, `YYYY-MM-DD`, whether or not the range holds it; null without one. */
  readonly since: string | null;
}

export interface Series extends Changed {
  readonly bars: readonly Bar[];
  /** Totals over the range; null when no day of the range is counted. */
  readonly visits: number | null;
  readonly pageViews: number | null;
  /** Whole percent between the compared spans; null when there are none or the one before holds 0. */
  readonly visitsChange: number | null;
  readonly pageViewsChange: number | null;
  /**
   * Visits of the range before for each bar, matched one by one, the running bar's up to the hours
   * that have ended (R526). They add up to `previousVisits`; null when that is null.
   */
  readonly earlier: readonly number[] | null;
  /** Key of the bar with the most visits, the earliest on a tie; null when every bar is 0 or not counted (R58). */
  readonly busiest: string | null;
}

/** Figures over the equal spans a change compares (R403). */
export interface Compared {
  readonly now: Figures;
  readonly before: Figures;
  /** The visits of `before` for each bar of the range (R526). */
  readonly earlier: readonly number[];
}

/** Totals of one range: null when none of its days is counted. */
export interface Totals {
  readonly visits: number | null;
  readonly pageViews: number | null;
}

/**
 * Whether a day is counted: on or after the first counted day. `firstCounted` null means no
 * day is counted (for example a site added after the range).
 */
export function isCounted(day: string, firstCounted: string | null): boolean {
  return firstCounted !== null && day >= firstCounted;
}

/** Sums the counted days of `days` that fall in `range`. */
export function totals(
  range: Range,
  days: readonly DayFigures[],
  firstCounted: string | null,
): Totals {
  if (!isCounted(range.to, firstCounted)) return { visits: null, pageViews: null };
  let visits = 0;
  let pageViews = 0;
  for (const day of days) {
    if (day.day < range.from || day.day > range.to || !isCounted(day.day, firstCounted)) continue;
    visits += day.visits;
    pageViews += day.pageViews;
  }
  return { visits, pageViews };
}

/** One bar per bucket of the range, from day totals (ascending or not). */
export function bars(
  range: Range,
  days: readonly DayFigures[],
  firstCounted: string | null,
): Bar[] {
  const out: Bar[] = [];
  const last = range.buckets.length - 1;
  let next = 0;
  // Equal days may land in either order: their figures add up the same.
  const sorted = [...days].sort((a, b) => (a.day < b.day ? -1 : 1));
  range.buckets.forEach((bucket, index) => {
    while (next < sorted.length && (sorted[next] as DayFigures).day < bucket.from) next += 1;
    const counted = isCounted(bucket.to, firstCounted);
    let visits = 0;
    let pageViews = 0;
    while (next < sorted.length && (sorted[next] as DayFigures).day <= bucket.to) {
      const day = sorted[next] as DayFigures;
      if (isCounted(day.day, firstCounted)) {
        visits += day.visits;
        pageViews += day.pageViews;
      }
      next += 1;
    }
    out.push({
      key: bucket.key,
      from: bucket.from,
      to: bucket.to,
      visits: counted ? visits : null,
      pageViews: counted ? pageViews : null,
      soFar: range.endsToday && index === last,
    });
  });
  return out;
}

/** The key of the bar with the most visits, the earliest on a tie; null when none is above 0. */
export function busiest(list: readonly Bar[]): string | null {
  let best: Bar | null = null;
  for (const bar of list) {
    if (bar.visits === null || bar.visits === 0) continue;
    if (best === null || bar.visits > (best.visits ?? 0)) best = bar;
  }
  return best === null ? null : best.key;
}

/**
 * A whole series: bars over `range`, totals, and the change of `compared`; null shows none.
 * `newVisits` is for a series of several sites; one site's visits are all compared or all new.
 */
export function series(
  range: Range,
  days: readonly DayFigures[],
  firstCounted: string | null,
  compared: Compared | null,
  newVisits?: number,
): Series {
  const list = bars(range, days, firstCounted);
  const now = totals(range, days, firstCounted);
  const change = (of: keyof Figures) =>
    compared === null ? null : changePercent(compared.now[of], compared.before[of]);
  return {
    bars: list,
    visits: now.visits,
    pageViews: now.pageViews,
    visitsChange: change("visits"),
    pageViewsChange: change("pageViews"),
    comparedVisits: compared?.now.visits ?? null,
    previousVisits: compared?.before.visits ?? null,
    newVisits: newVisits ?? (compared === null ? (now.visits ?? 0) : 0),
    earlier: compared?.earlier ?? null,
    busiest: busiest(list),
    since: firstCounted,
  };
}

/** Adds figures up; 0 for none. */
export function sumFigures(list: readonly Figures[]): Figures {
  let visits = 0;
  let pageViews = 0;
  for (const figures of list) {
    visits += figures.visits;
    pageViews += figures.pageViews;
  }
  return { visits, pageViews };
}

/** Home's change: the spans of the sites that have one added up; null when none has (R405). */
export function sumCompared(list: readonly (Compared | null)[]): Compared | null {
  const shown = list.filter((compared) => compared !== null);
  if (shown.length === 0) return null;
  return {
    now: sumFigures(shown.map((compared) => compared.now)),
    before: sumFigures(shown.map((compared) => compared.before)),
    earlier: addUp(shown.map((compared) => compared.earlier)).map((visits) => visits ?? 0),
  };
}

/** What a change compares: `now`, and the days read of the range `before`, counted throughout. */
export function compareWith(now: Figures, before: Range, days: readonly DayFigures[]): Compared {
  return {
    now,
    before: sumFigures(days),
    earlier: bars(before, days, before.from).map((bar) => bar.visits ?? 0),
  };
}

/** Lists over the same bars added up, bar by bar; null where no list has a figure. */
export function addUp(lists: readonly BarVisits[]): (number | null)[] {
  const [first = [], ...rest] = lists;
  const sums = [...first];
  for (const list of rest) {
    list.forEach((visits, bar) => {
      if (visits !== null) sums[bar] = (sums[bar] ?? 0) + visits;
    });
  }
  return sums;
}

/** The visits of a series for each of its bars. */
export const barVisits = ({ bars: list }: Pick<Series, "bars">): BarVisits =>
  list.map((bar) => bar.visits);

/**
 * The figures of a row as one attribute (R537), read back with
 * `split(" ").map((v) => (v === "-" ? null : Number(v)))`: a bar not counted cannot pass for a 0.
 */
export function packBars(visits: BarVisits): string {
  return visits.map((value) => value ?? "-").join(" ");
}

/** Adds day totals of several series day by day (Home's all-sites total). */
export function sumDays(lists: readonly (readonly DayFigures[])[]): DayFigures[] {
  const byDay = new Map<string, { visits: number; pageViews: number }>();
  for (const list of lists) {
    for (const day of list) {
      const found = byDay.get(day.day);
      if (found === undefined) byDay.set(day.day, { visits: day.visits, pageViews: day.pageViews });
      else {
        found.visits += day.visits;
        found.pageViews += day.pageViews;
      }
    }
  }
  return [...byDay.entries()]
    .sort(([a], [b]) => (a < b ? -1 : 1)) // days are unique keys here
    .map(([day, figures]) => ({ day, ...figures }));
}
