// Ranges, bars and the change between ranges. Pure: no I/O, no clock; "today" is passed in.

import { dayNumber, dayString, firstHourOf, HOUR_MS, hourIndex, localDay } from "../store";

export const RANGE_LENGTHS = ["7d", "30d", "12m"] as const;
export type RangeLength = (typeof RANGE_LENGTHS)[number];

export function isRangeLength(value: string): value is RangeLength {
  return (RANGE_LENGTHS as readonly string[]).includes(value);
}

/** One bar of a chart: a day (`YYYY-MM-DD`) or a calendar month (`YYYY-MM`). */
export interface Bucket {
  readonly key: string;
  /** First day of the bar, `YYYY-MM-DD`. */
  readonly from: string;
  /** Last day of the bar, `YYYY-MM-DD`; today for the running bar. */
  readonly to: string;
}

export interface Range {
  readonly length: RangeLength;
  /** Whole ranges back from the one ending today; 0 is the range ending today (R40). */
  readonly back: number;
  /** First day, `YYYY-MM-DD`. */
  readonly from: string;
  /** Last day, `YYYY-MM-DD`: today when the range ends today, never later. */
  readonly to: string;
  /** The range ends today: "later" is disabled and there is no "Back to today" (R40, R40a). */
  readonly endsToday: boolean;
  /** One bucket per bar, oldest first (R41). */
  readonly buckets: readonly Bucket[];
}

/** The calendar day, `YYYY-MM-DD`, of an instant in the instance's time zone (R24). */
export function todayIn(now: number, timeZone: string): string {
  return localDay(now, timeZone);
}

/** Months since year 0 of a `YYYY-MM-DD` day. */
function monthIndex(day: string): number {
  dayNumber(day);
  return Number(day.slice(0, 4)) * 12 + Number(day.slice(5, 7)) - 1;
}

function monthKey(index: number): string {
  const year = Math.floor(index / 12);
  const month = index - year * 12 + 1;
  return `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}`;
}

/** The last day of a month, for any year from 0: day 0 of the next month. */
function lastDayOfMonth(index: number): string {
  // setUTCFullYear keeps years 0 to 99 as written, where Date.UTC would read them as 19xx.
  const date = new Date(0);
  date.setUTCFullYear(0, index + 1, 0);
  return date.toISOString().slice(0, 10);
}

/** Adds whole days to a `YYYY-MM-DD` day. */
export function addDays(day: string, days: number): string {
  return dayString(dayNumber(day) + days);
}

/** The later of two days. */
export function laterOf(a: string, b: string): string {
  return a > b ? a : b;
}

/** No range, nor the range before it that the change reads (R42), starts before this day. */
export const EARLIEST_DAY = "1970-01-01";

/**
 * The furthest `back` for `length` whose range and the range before it start on or after
 * EARLIEST_DAY (R40); 0 at least, since the range ending today is always shown.
 */
export function maxBack(length: RangeLength, today: string): number {
  if (length === "12m") {
    // The range before `back` starts 12 * back + 23 months before today's month.
    const months = monthIndex(today) - monthIndex(EARLIEST_DAY);
    return Math.max(0, Math.floor((months - 23) / 12));
  }
  const size = length === "7d" ? 7 : 30;
  // The range before `back` starts size * (back + 2) - 1 days before today.
  // dayNumber counts days from 1970-01-01, which is EARLIEST_DAY.
  const days = dayNumber(today);
  return Math.max(0, Math.floor((days + 1 - 2 * size) / size));
}

/**
 * The range of `length` that lies `back` whole ranges before the one ending `today`.
 * 7 and 30 days have one bucket per day; 12 months one per calendar month, the last being
 * the month of the range's end.
 */
export function rangeAt(length: RangeLength, today: string, back = 0): Range {
  if (!Number.isSafeInteger(back) || back < 0) {
    throw new RangeError("back must be a whole number of ranges, 0 or more");
  }
  const endsToday = back === 0;
  if (length === "12m") {
    const last = monthIndex(today) - 12 * back;
    const buckets: Bucket[] = [];
    for (let index = last - 11; index <= last; index += 1) {
      const key = monthKey(index);
      const to = index === last && endsToday ? today : lastDayOfMonth(index);
      buckets.push({ key, from: `${key}-01`, to });
    }
    const first = buckets[0] as Bucket;
    const end = buckets[buckets.length - 1] as Bucket;
    return { length, back, from: first.from, to: end.to, endsToday, buckets };
  }
  const size = length === "7d" ? 7 : 30;
  const end = dayNumber(today) - size * back;
  const buckets: Bucket[] = [];
  for (let n = end - size + 1; n <= end; n += 1) {
    const day = dayString(n);
    buckets.push({ key: day, from: day, to: day });
  }
  return { length, back, from: dayString(end - size + 1), to: dayString(end), endsToday, buckets };
}

/** The fewest bars a chart draws (R480): 7 days, or 3 months on 12 months. */
const LEAST_BARS: Readonly<Record<RangeLength, number>> = { "7d": 7, "30d": 7, "12m": 3 };

/**
 * The part of `range` a chart draws and its label names (R480): from the bar holding `since`, the
 * first counted day, and at least LEAST_BARS up to the range's end. Whole when no day is counted.
 */
export function drawnRange(range: Range, since: string | null): Range {
  if (since === null || since > range.to) return range;
  const first = range.buckets.findIndex((bucket) => bucket.to >= since);
  const start = Math.min(first, range.buckets.length - LEAST_BARS[range.length]);
  const buckets = range.buckets.slice(start);
  return { ...range, from: (buckets[0] as Bucket).from, buckets };
}

/** The range just before `range`, of the same length (R42). */
export function rangeBefore(range: Range, today: string): Range {
  return rangeAt(range.length, today, range.back + 1);
}

/** UTC hours by their start, both included, in epoch milliseconds. */
export interface HourSpan {
  readonly from: number;
  readonly to: number;
}

/** The equal spans of time a range and the range before it are compared over (R403). */
export interface Comparison {
  /** First and last of the whole days compared in the range before, `YYYY-MM-DD`. */
  readonly from: string;
  readonly to: string;
  /** The hours compared of the day after `to`; null when there are none. */
  readonly hours: HourSpan | null;
  /** The range's own hours that are not compared: the running one on; null when it has ended. */
  readonly leftOut: HourSpan | null;
}

/** The hours `first` to `end` (not included), in hours since the epoch; null when there are none. */
function hourSpan(first: number, end: number): HourSpan | null {
  return first < end ? { from: first * HOUR_MS, to: (end - 1) * HOUR_MS } : null;
}

/** The day the running hour is counted for, and how many of that day's hours have ended. */
export interface RunningDay {
  readonly day: string;
  readonly ended: number;
}

/**
 * The running day of the store, which counts an hour for the day it starts in: in a zone whose offset
 * is not a whole hour that is still yesterday while the hour that holds midnight runs.
 */
export function runningDay(now: number, timeZone: string): RunningDay {
  const hour = hourIndex(now);
  const day = localDay(hour * HOUR_MS, timeZone);
  return { day, ended: hour - firstHourOf(day, timeZone) };
}

/** The first `count` hours of a day, or all it has where a clock change made it shorter. */
export function firstHours(day: string, count: number, timeZone: string): HourSpan | null {
  const first = firstHourOf(day, timeZone);
  return hourSpan(first, Math.min(first + count, firstHourOf(addDays(day, 1), timeZone)));
}

/** The same day of the month that ends on `end`, or `end` when the month has no such day. */
export function sameDayIn(end: string, day: string): string {
  const same = `${end.slice(0, 8)}${day.slice(8)}`;
  return same < end ? same : end;
}

/**
 * What the change of `range` compares (R403). A range that has ended is compared with the whole
 * range before. One that ends today is compared up to the running hour, with as many hours of the
 * matching day: the last one on 7 and 30 days, the same day of the month on 12 months, or that
 * month's last day when it has no such day; days after it are left out (R403a).
 */
export function comparison(range: Range, now: number, timeZone: string): Comparison {
  const today = todayIn(now, timeZone);
  const before = rangeBefore(range, today);
  if (!range.endsToday) return { from: before.from, to: before.to, hours: null, leftOut: null };
  let matching = range.length === "12m" ? sameDayIn(before.to, today) : before.to;
  const running = runningDay(now, timeZone);
  // The running hour can have started yesterday: then it is yesterday that is compared in part, with
  // the day before the matching day.
  if (running.day < today) matching = addDays(matching, -1);
  return {
    from: before.from,
    to: addDays(matching, -1),
    hours: firstHours(matching, running.ended, timeZone),
    leftOut: hourSpan(hourIndex(now), firstHourOf(addDays(today, 1), timeZone)),
  };
}

/**
 * The change from `previous` to `current` as a whole percent, halves rounded away from zero
 * (R42). Null when the range before holds no counted day (`previous` null) or holds 0, since
 * no percent can be named then.
 */
export function changePercent(current: number, previous: number | null): number | null {
  if (previous === null || previous === 0) return null;
  // Whole numbers only, so 14.5 is never read as 14.4999.
  const scaled = Math.abs(current - previous) * 100;
  let whole = Math.floor(scaled / previous);
  if (2 * (scaled - whole * previous) >= previous) whole += 1;
  return current < previous && whole !== 0 ? -whole : whole;
}

/** The first counted day of a site: the day it was added on, in the instance's time zone (R43). */
export function addedDay(addedAt: number, timeZone: string): string {
  return localDay(addedAt, timeZone);
}

/**
 * The hour a site was added in, when it began the day before the site's first day: the store counts
 * it for that day. Null otherwise, as always where the zone is off by whole hours.
 */
export function addedHour(addedAt: number, timeZone: string): HourSpan | null {
  const start = hourIndex(addedAt) * HOUR_MS;
  if (localDay(start, timeZone) === addedDay(addedAt, timeZone)) return null;
  return { from: start, to: start };
}
