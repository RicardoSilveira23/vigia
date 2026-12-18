// The four measures of the Traffic chart (R157) and the buckets it draws them in (R159). The two
// counts come from the stored hourly totals; loading speed and the not-found share are read from
// the stored complete days, as the Health tab reads them.
import { DAY_MS, floorDay } from "../collection/window";
import { dayWindow } from "./breakdowns";
import { dueEnd } from "./due";
import type { Resolution, ResolvedRange, Span } from "./range";
import type { ReportingStore } from "./read-store";
import type { GrainName, MeasureName } from "./rules";
import { buildPoints, type Point } from "./series";
import { METRICS, median } from "./speed";

/** R159: per hour is offered for ranges up to this many days. */
export const HOURLY_DAYS = 30;

/** Whether the measure is a count: the two a chart can draw per hour. */
export function isCount(measure: MeasureName): boolean {
  return measure === "visits" || measure === "views";
}

function daysOf(range: Span): number {
  return (range.end.getTime() - range.start.getTime()) / DAY_MS;
}

/** R159: whether the per day / per hour control is shown: a count, and a range of 2 to 30 days. */
export function offersHour(range: Span, measure: MeasureName): boolean {
  const days = daysOf(range);
  return isCount(measure) && days > 1 && days <= HOURLY_DAYS;
}

/**
 * R159: the buckets the chart draws. A count over 30 days or less follows the grain, and a single
 * day is always hours; longer ranges and the other measures use days, or months past 180 days.
 */
export function chartResolution(
  range: ResolvedRange,
  measure: MeasureName,
  grain: GrainName,
): Resolution {
  if (isCount(measure)) {
    const days = daysOf(range);
    if (days <= 1) return "hour";
    if (days <= HOURLY_DAYS) return grain === "hour" ? "hour" : "day";
  }
  return range.resolution === "month" ? "month" : "day";
}

/** The figures a measure that is read from stored days draws: per bucket and over the whole range. */
export interface DayFigures {
  readonly points: readonly Point[];
  readonly previousPoints: readonly Point[];
  readonly total: number | null;
  readonly earlier: number | null;
}

type DayValues = ReadonlyMap<string, number>;

/** What one range of whole days gives: a value per bucket and one for the range. */
interface Read {
  readonly buckets: DayValues;
  readonly total: number | null;
}

type Reader = (from: string, to: string, length: number) => Read;

function pointsOf(
  span: Span,
  resolution: Resolution,
  read: Read,
  due: Date | undefined,
): readonly Point[] {
  return buildPoints(
    { start: floorDay(span.start), end: span.end },
    resolution,
    read.buckets,
    new Set(),
    // No stored hours are counted, so that a day not yet due reads "not yet collected", not "no data".
    new Map(),
    due,
  );
}

function figures(
  range: ResolvedRange,
  resolution: Resolution,
  now: Date,
  reader: Reader,
): DayFigures {
  const length = resolution === "month" ? 7 : 10;
  const window = dayWindow(range, now);
  const empty: Read = { buckets: new Map(), total: null };
  const current = window.due === 0 ? empty : reader(window.from, window.to, length);
  let earlier = empty;
  if (range.previous !== null) {
    const before = dayWindow({ ...range, ...range.previous, previous: null }, now);
    if (before.due > 0) earlier = reader(before.from, before.to, length);
  }
  return {
    points: pointsOf(range.drawn, resolution, current, dueEnd(now, "day")),
    previousPoints:
      range.previous === null ? [] : pointsOf(range.previous, resolution, earlier, undefined),
    total: current.total,
    earlier: range.previous === null ? null : earlier.total,
  };
}

/** R157: loading speed, in seconds: the middle of the daily figures, per bucket and over the range. */
export function speedFigures(
  store: ReportingStore,
  site: string,
  range: ResolvedRange,
  resolution: Resolution,
  now: Date,
): DayFigures {
  const metric = METRICS.find((m) => m.id === "lcp");
  return figures(range, resolution, now, (from, to, length) => {
    if (metric === undefined) return { buckets: new Map(), total: null };
    const perBucket = new Map<string, number[]>();
    const all: number[] = [];
    for (const day of store.vitalsDays(site, from, to)) {
      const stored = metric.pick(day);
      if (stored === null) continue;
      const value = metric.convert(stored);
      all.push(value);
      const key = day.day.slice(0, length);
      perBucket.set(key, [...(perBucket.get(key) ?? []), value]);
    }
    const buckets = new Map<string, number>();
    for (const [key, list] of perBucket) buckets.set(key, median(list) ?? 0);
    return { buckets, total: median(all) };
  });
}

/** R157: the not-found share, in percent: the 404 requests over the requests of the complete days. */
export function notFoundFigures(
  store: ReportingStore,
  site: string,
  range: ResolvedRange,
  resolution: Resolution,
  now: Date,
): DayFigures {
  return figures(range, resolution, now, (from, to, length) => {
    const status = store.checkFigures(site, from, to).days;
    if (status.length === 0) return { buckets: new Map(), total: null };
    const missing = new Map(
      store.valueDays(site, "status", "404", from, to).map((d) => [d.day, d.n ?? 0]),
    );
    const sums = new Map<string, { requests: number; missing: number }>();
    let [requests, notFound] = [0, 0];
    for (const day of status) {
      const found = Math.min(missing.get(day.day) ?? 0, day.requests);
      requests += day.requests;
      notFound += found;
      const key = day.day.slice(0, length);
      const sum = sums.get(key) ?? { requests: 0, missing: 0 };
      sums.set(key, { requests: sum.requests + day.requests, missing: sum.missing + found });
    }
    const buckets = new Map<string, number>();
    for (const [key, sum] of sums) {
      if (sum.requests > 0) buckets.set(key, (sum.missing / sum.requests) * 100);
    }
    return { buckets, total: requests > 0 ? (notFound / requests) * 100 : null };
  });
}
