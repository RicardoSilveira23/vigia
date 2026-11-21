// Plain functions: no I/O. Turns the chosen range (R31) into UTC bounds and a point resolution.
import { DAY_MS, floorDay, floorHour, HOUR_MS } from "../collection/window";
import { isCalendarDate, type Query, type RangeName } from "./rules";

export type Resolution = "hour" | "day" | "month";

/** UTC bounds: `start` is included, `end` is not. */
export interface Span {
  readonly start: Date;
  readonly end: Date;
}

export interface ResolvedRange extends Span {
  readonly resolution: Resolution;
  /** The equal-length range that ends where this one starts; null for `all`. */
  readonly previous: Span | null;
}

/**
 * A custom range longer than this starts no earlier than the oldest stored data and, failing
 * that, is cut at its start, so that a page stays a bounded size.
 */
export const MAX_SPAN_DAYS = 3650;

/** R70: the length in days of each named range (12 months: 365 days). */
const NAMED_DAYS: Readonly<Record<string, number>> = {
  "24h": 1,
  "7d": 7,
  "30d": 30,
  "90d": 90,
  "12m": 365,
};

/** R31: hourly points up to 7 days, daily points up to 180 days, monthly beyond. */
export function resolutionForDays(days: number): Resolution {
  if (days <= 7) return "hour";
  return days <= 180 ? "day" : "month";
}

/**
 * `earliest` is the oldest stored per-site hour or zone day, used by `all` and by a very long custom range. 24h and 7d end at
 * the last whole hour; the others end with the current UTC day.
 */
export function resolveRange(
  query: Extract<Query, { ok: true }>,
  now: Date,
  earliest: Date | null,
): ResolvedRange {
  const endOfToday = new Date(floorDay(now).getTime() + DAY_MS);
  let start: Date;
  let end: Date;
  if (query.end !== undefined && query.range !== "all" && query.range !== "custom") {
    // R31: whole UTC days ending with the end day.
    end = new Date(Date.parse(`${query.end}T00:00:00Z`) + DAY_MS);
    start = new Date(end.getTime() - (NAMED_DAYS[query.range] ?? 30) * DAY_MS);
    return finish(query, start, end);
  }
  switch (query.range) {
    case "24h":
    case "7d": {
      end = floorHour(now);
      start = new Date(end.getTime() - (query.range === "24h" ? 24 * HOUR_MS : 7 * DAY_MS));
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
      end = endOfToday;
      start = floorDay(earliest ?? now);
      break;
    }
    default: {
      end = endOfToday;
      start = new Date(end.getTime() - (NAMED_DAYS[query.range] ?? 30) * DAY_MS);
    }
  }
  return finish(query, start, end);
}

function finish(query: Extract<Query, { ok: true }>, start: Date, end: Date): ResolvedRange {
  const days = (end.getTime() - start.getTime()) / DAY_MS;
  const previous =
    query.range === "all"
      ? null
      : { start: new Date(start.getTime() - (end.getTime() - start.getTime())), end: start };
  return { start, end, resolution: resolutionForDays(days), previous };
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

/**
 * R70, R71: where "Earlier period" and "Later period" lead from `query`, or null when the link is
 * inert. `earliest` is the oldest stored hour or day the page can show. A named range moves its end
 * day by its length; a step that reaches the current day or later is the plain named range. A custom
 * range moves both dates by its length and never ends after the current day.
 */
export function stepRange(
  query: Extract<Query, { ok: true }>,
  now: Date,
  direction: Direction,
  earliest: Date | null,
): RangeTarget | null {
  if (query.range === "all") return null;
  const today = now.toISOString().slice(0, 10);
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
  const length = NAMED_DAYS[query.range] ?? 30;
  const last = query.end ?? today;
  if (direction === "later") {
    if (query.end === undefined) return null;
    const end = shiftDay(query.end, length);
    if (end === null) return null;
    return named(query.range, end >= today ? undefined : end);
  }
  const end = shiftDay(last, -length);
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
