// Plain functions: no I/O. Turns the chosen range (R31) into UTC bounds and a point resolution.
import { DAY_MS, floorDay, floorHour, HOUR_MS } from "../collection/window";
import type { Query } from "./rules";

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

const NAMED_DAYS: Readonly<Record<string, number>> = { "30d": 30, "90d": 90, "12m": 365 };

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
  const days = (end.getTime() - start.getTime()) / DAY_MS;
  const previous =
    query.range === "all"
      ? null
      : { start: new Date(start.getTime() - (end.getTime() - start.getTime())), end: start };
  return { start, end, resolution: resolutionForDays(days), previous };
}
