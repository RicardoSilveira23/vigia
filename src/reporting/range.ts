// Plain functions: no I/O. Turns the chosen range (R31, R333 to R337) into UTC bounds and a point resolution.
import { DAY_MS, floorDay, floorHour, HOUR_MS } from "../collection/window";
import {
  DEFAULT_GRAIN,
  DEFAULT_MEASURE,
  DEFAULT_TAB,
  isCalendarDate,
  type Query,
  type RangeName,
} from "./rules";

export type Resolution = "hour" | "day" | "month";

/** UTC bounds: `start` is included, `end` is not. */
export interface Span {
  readonly start: Date;
  readonly end: Date;
}

export interface ResolvedRange extends Span {
  readonly resolution: Resolution;
  /** The equal period that ends where this one starts (R339); null for `all`. */
  readonly previous: Span | null;
  /**
   * R335: the day (the month at a monthly resolution) that is not over yet, shown as one more bar
   * and never counted in a figure, a change or a list; null at 24h and when the range ends earlier.
   */
  readonly unfinished: Span | null;
  /**
   * The span a chart draws its buckets over: the range, and through the end of today when the
   * unfinished bucket is one more bar. Never the span of a figure, a change or a list.
   */
  readonly drawn: Span;
}

/**
 * A custom range longer than this starts no earlier than the oldest stored data and, failing
 * that, is cut at its start, so that a page stays a bounded size.
 */
export const MAX_SPAN_DAYS = 3650;

/** R333: the length in days of each named range; 12m is 12 whole calendar months (R334). */
const NAMED_DAYS: Readonly<Record<string, number>> = {
  "24h": 1,
  "7d": 7,
  "30d": 30,
  "90d": 90,
};

/** R334: the most whole days a range or All counts per day; beyond it a bar is a month. */
export const MAX_DAILY_DAYS = 90;

/** R343: hourly bars for one day, daily up to 90 days, monthly beyond. */
export function resolutionForDays(days: number): Resolution {
  if (days <= 1) return "hour";
  return days <= MAX_DAILY_DAYS ? "day" : "month";
}

/** The first day of the month `months` after the month of `date`. */
function monthStart(date: Date, months = 0): Date {
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + months, 1));
}

/**
 * `earliest` is the oldest stored per-site hour or zone day, used by `all` and by a very long custom
 * range. R333, R334: 7d, 30d and 90d end with yesterday, 12m with the last whole month, All with
 * yesterday (days) or the last whole month; 24h ends at the last whole hour. With an end day a named
 * range ends with that day, or with that day's month for 12m, never after yesterday or the last
 * whole month. Today (the current month at 12m) is `unfinished`, outside every bound.
 */
export function resolveRange(
  query: Extract<Query, { ok: true }>,
  now: Date,
  earliest: Date | null,
): ResolvedRange {
  const today = floorDay(now);
  const endDay =
    query.end === undefined ? null : new Date(Date.parse(`${query.end}T00:00:00Z`) + DAY_MS);
  let start: Date;
  let end: Date;
  switch (query.range) {
    case "24h": {
      // R336: the last 24 whole hours, or the whole day of the end day.
      end =
        endDay === null ? floorHour(now) : new Date(Math.min(endDay.getTime(), today.getTime()));
      start = new Date(end.getTime() - 24 * HOUR_MS);
      break;
    }
    case "12m": {
      const last = monthStart(now);
      end =
        endDay === null
          ? last
          : new Date(
              Math.min(monthStart(new Date(endDay.getTime() - 1), 1).getTime(), last.getTime()),
            );
      start = monthStart(end, -12);
      break;
    }
    case "custom": {
      start = new Date(`${query.from}T00:00:00Z`);
      end = new Date(Date.parse(`${query.to}T00:00:00Z`) + DAY_MS);
      if (end.getTime() - start.getTime() > MAX_SPAN_DAYS * DAY_MS) {
        if (earliest !== null) {
          // Never past the end: a range wholly before the data stays put and reads "no data".
          const oldest = new Date(Math.max(start.getTime(), floorDay(earliest).getTime()));
          if (oldest.getTime() < end.getTime()) start = oldest;
        }
        if (end.getTime() - start.getTime() > MAX_SPAN_DAYS * DAY_MS) {
          start = new Date(end.getTime() - MAX_SPAN_DAYS * DAY_MS);
        }
      }
      break;
    }
    case "all": {
      start = floorDay(earliest ?? now);
      const daily = (today.getTime() - start.getTime()) / DAY_MS <= MAX_DAILY_DAYS;
      end = daily ? today : monthStart(now);
      return finish(query, start, end, now, daily ? "day" : "month");
    }
    default: {
      const days = NAMED_DAYS[query.range] ?? 30;
      end = endDay === null ? today : new Date(Math.min(endDay.getTime(), today.getTime()));
      start = new Date(end.getTime() - days * DAY_MS);
    }
  }
  return finish(query, start, end, now);
}

function finish(
  query: Extract<Query, { ok: true }>,
  start: Date,
  end: Date,
  now: Date,
  chosen?: Resolution,
): ResolvedRange {
  const resolution = chosen ?? resolutionForDays((end.getTime() - start.getTime()) / DAY_MS);
  let previous: Span | null;
  if (query.range === "all") previous = null;
  else if (query.range === "12m") previous = { start: monthStart(start, -12), end: start };
  else
    previous = { start: new Date(start.getTime() - (end.getTime() - start.getTime())), end: start };
  // R335: the bucket that is not over yet, when the range runs up to it or through it.
  const open = resolution === "month" ? monthStart(now) : floorDay(now);
  const openEnd = resolution === "month" ? monthStart(now, 1) : new Date(open.getTime() + DAY_MS);
  const unfinished =
    resolution === "hour" ||
    // A custom range that ends before today is not followed by it; a named one ends where it starts.
    end.getTime() < open.getTime() + (query.range === "custom" ? 1 : 0) ||
    start.getTime() >= openEnd.getTime()
      ? null
      : { start: open, end: openEnd };
  const drawn =
    unfinished === null || end.getTime() > open.getTime()
      ? { start, end }
      : { start, end: new Date(floorDay(now).getTime() + DAY_MS) };
  return { start, end, resolution, previous, unfinished, drawn };
}

/** The range a link sets, in the address's own terms; `end` only for a named range. */
export interface RangeTarget {
  readonly range: RangeName;
  readonly from: string | undefined;
  readonly to: string | undefined;
  readonly end: string | undefined;
}

export type Direction = "earlier" | "later";

/** `day` moved by `days` whole days, or null when the result is not a four-digit year. */
function shiftDay(day: string, days: number): string | null {
  const moved = new Date(Date.parse(`${day}T00:00:00Z`) + days * DAY_MS);
  const text = Number.isNaN(moved.getTime()) ? "" : moved.toISOString().slice(0, 10);
  return isCalendarDate(text) ? text : null;
}

/** The last day of the month `months` after the month of `day`, or null outside four-digit years. */
function shiftMonthEnd(day: string, months: number): string | null {
  const at = new Date(Date.parse(`${day}T00:00:00Z`));
  const last = new Date(Date.UTC(at.getUTCFullYear(), at.getUTCMonth() + months + 1, 0));
  const text = Number.isNaN(last.getTime()) ? "" : last.toISOString().slice(0, 10);
  return isCalendarDate(text) ? text : null;
}

/**
 * R337: where "Earlier period" and "Later period" lead from `query`, or null when the link is
 * inert. `earliest` is the oldest stored hour or day the page can show. A step ends on the day (the
 * month at 12m) before the first one shown, so no day is in two neighbouring periods: a named range
 * moves its end day by its length from yesterday; the first step back from 24h is yesterday. A step
 * that reaches yesterday or later is the plain named range. A custom range moves both dates by its
 * length and never ends after the current day.
 */
export function stepRange(
  query: Extract<Query, { ok: true }>,
  now: Date,
  direction: Direction,
  earliest: Date | null,
): RangeTarget | null {
  if (query.range === "all") return null;
  const today = now.toISOString().slice(0, 10);
  const yesterday = shiftDay(today, -1) ?? today;
  if (query.range === "custom") {
    if (query.from === undefined || query.to === undefined) return null;
    const length = (Date.parse(query.to) - Date.parse(query.from)) / DAY_MS + 1;
    if (direction === "later") {
      if (query.to >= today) return null;
      const to = shiftDay(query.to, length);
      if (to === null) return null;
      // Past the current day: the range keeps its length and ends there.
      if (to > today) return custom(shiftDay(today, 1 - length), today);
      return custom(shiftDay(query.from, length), to);
    }
    const to = shiftDay(query.to, -length);
    const from = shiftDay(query.from, -length);
    return to === null || from === null || endsBefore(to, earliest) ? null : custom(from, to);
  }
  if (query.range === "12m") {
    const plain = shiftMonthEnd(today, -1);
    if (plain === null) return null;
    if (direction === "later") {
      if (query.end === undefined) return null;
      const end = shiftMonthEnd(query.end, 12);
      return end === null ? null : named("12m", end >= plain ? undefined : end);
    }
    const end = shiftMonthEnd(query.end ?? plain, -12);
    return end === null || endsBefore(end, earliest) ? null : named("12m", end);
  }
  const length = NAMED_DAYS[query.range] ?? 30;
  if (direction === "later") {
    if (query.end === undefined) return null;
    const end = shiftDay(query.end, length);
    if (end === null) return null;
    // 24h: the plain range is the last 24 hours, so yesterday is a step of its own.
    return named(
      query.range,
      end > yesterday || (end === yesterday && query.range !== "24h") ? undefined : end,
    );
  }
  const end =
    query.end === undefined && query.range === "24h"
      ? yesterday
      : shiftDay(query.end ?? yesterday, -length);
  return end === null || endsBefore(end, earliest) ? null : named(query.range, end);
}

/** True when no stored hour lies in a range whose last day is `day`. */
function endsBefore(day: string, earliest: Date | null): boolean {
  return earliest === null || Date.parse(`${day}T00:00:00Z`) + DAY_MS <= earliest.getTime();
}

function custom(from: string | null, to: string | null): RangeTarget | null {
  return from === null || to === null ? null : { range: "custom", from, to, end: undefined };
}

function named(range: RangeName, end: string | undefined): RangeTarget {
  return { range, from: undefined, to: undefined, end };
}

/**
 * R349: the days a check is rated over: the 30 whole UTC days ending with yesterday, whatever
 * range or step a page shows. It is the latest 30d range itself.
 */
export function stateRange(now: Date): ResolvedRange {
  return resolveRange(
    {
      ok: true,
      range: "30d",
      from: undefined,
      to: undefined,
      end: undefined,
      tab: DEFAULT_TAB,
      measure: DEFAULT_MEASURE,
      grain: DEFAULT_GRAIN,
      page: undefined,
    },
    now,
    null,
  );
}

/** R351: whether the page shows the days the state covers, so that its words need no "last 30 days". */
export function showsStateDays(
  query: Pick<Extract<Query, { ok: true }>, "range" | "end">,
): boolean {
  return query.range === "30d" && query.end === undefined;
}
