// Ranges, bars and the change between ranges. Pure: no I/O, no clock; "today" is passed in.

import { dayNumber, dayString, localDay } from "../store";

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

function lastDayOfMonth(index: number): string {
  const year = Math.floor(index / 12);
  const month = index - year * 12;
  return dayString(Date.UTC(year, month + 1, 0) / 86_400_000);
}

/** Adds whole days to a `YYYY-MM-DD` day. */
export function addDays(day: string, days: number): string {
  return dayString(dayNumber(day) + days);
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

/** The range just before `range`, of the same length (R42). */
export function rangeBefore(range: Range, today: string): Range {
  return rangeAt(range.length, today, range.back + 1);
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
