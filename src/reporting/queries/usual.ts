// What is usual for a day, a month and a weekday of a site (R533, R534, R540a). Plain functions: no
// I/O, no clock; the running day and the figures are passed in. A mean is not rounded here.
import { dayNumber } from "../../store";
import { addDays, type Bucket, type Range, type RunningDay } from "../dates";

/** How far back the same weekdays are looked for: 8 weeks. */
export const DAYS_BACK = 56;
/** Fewer same weekdays than this say nothing of a weekday (R533). */
const LEAST_DAYS = 2;
/** A week is shown once a weekday has this many days (R540a). */
const LEAST_WEEKS = 3;

/** The days of a site that were counted whole, both included; none when `to` is before `from`. */
export interface WholeDays {
  readonly from: string;
  readonly to: string;
}

/**
 * The days after `first`, the day the site was added, which was counted only in part (R404), up to
 * the last one of which every hour has ended.
 */
export function wholeDays(first: string, running: RunningDay): WholeDays {
  return { from: addDays(first, 1), to: addDays(running.day, -1) };
}

/**
 * The days whose mean is the usual of `day` (R533): the same weekdays in the 56 days before it, or
 * the finished days of the range when there are fewer than 2 of them. Only days counted whole.
 */
export function usualDays(day: string, range: Range, whole: WholeDays): string[] {
  const isWhole = (other: string) => other >= whole.from && other <= whole.to;
  const same: string[] = [];
  for (let back = 7; back <= DAYS_BACK; back += 7) same.push(addDays(day, -back));
  const found = same.filter(isWhole);
  if (found.length >= LEAST_DAYS) return found;
  return range.buckets.map((bucket) => bucket.key).filter(isWhole);
}

/** The months whose mean is the usual of a month: the finished ones of the range, counted whole. */
export function usualMonths(range: Range, whole: WholeDays): Bucket[] {
  return range.buckets.filter((month) => month.from >= whole.from && month.to <= whole.to);
}

/** The mean; null for none. */
export function mean(values: readonly number[]): number | null {
  if (values.length === 0) return null;
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

export interface UsualWeek {
  /** The mean visits of each weekday, Monday first. */
  readonly days: readonly number[];
  /** The most days a weekday has: how many weeks back the means reach. */
  readonly weeks: number;
}

/**
 * The mean of each weekday over the last 56 finished days (R540a); null when no weekday has 3 days
 * counted whole or one has none, and when no day had a visit.
 */
export function usualWeek(whole: WholeDays, visitsOf: (day: string) => number): UsualWeek | null {
  const weekdays: number[][] = [[], [], [], [], [], [], []];
  for (let back = 0; back < DAYS_BACK; back += 1) {
    const day = addDays(whole.to, -back);
    if (day < whole.from) break;
    // Day 0, 1 January 1970, was a Thursday.
    weekdays[(dayNumber(day) + 3) % 7]?.push(visitsOf(day));
  }
  const weeks = Math.max(...weekdays.map((visits) => visits.length));
  const days = weekdays.map(mean).filter((visits) => visits !== null);
  if (weeks < LEAST_WEEKS || days.length < 7) return null;
  return days.some((visits) => visits > 0) ? { days, weeks } : null;
}
