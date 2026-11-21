import { dayIso } from "./store";
import { DAY_MS, floorDay } from "./window";

// Rules for the whole-zone daily totals (R10). Plain functions with no I/O.

/** Cloudflare serves at most this many days back, whatever discovery says. */
export const MAX_HISTORY_DAYS = 365;

export interface ZoneTotals {
  readonly requests: number;
  readonly pageViews: number;
  readonly bytes: number;
  readonly cachedRequests: number;
  readonly uniques: number;
}

export interface ZoneDay extends ZoneTotals {
  readonly day: string;
  /** False for the current day. */
  readonly complete: boolean;
}

/**
 * The first UTC day the series asks for: the first day starting at or after `oldestHour`, and
 * never more than 365 days before today.
 */
export function firstDay(oldestHour: Date, now: Date): Date {
  const reach = new Date(floorDay(now).getTime() - (MAX_HISTORY_DAYS - 1) * DAY_MS);
  const day = floorDay(oldestHour);
  const start = day.getTime() < oldestHour.getTime() ? new Date(day.getTime() + DAY_MS) : day;
  return start.getTime() < reach.getTime() ? reach : start;
}

/**
 * The days to fetch, oldest first: yesterday and today (R12) and every day from `first` to today
 * without a whole-day marker (R11).
 */
export function neededDays(input: {
  readonly first: Date;
  readonly now: Date;
  readonly complete: ReadonlySet<string>;
}): string[] {
  const today = floorDay(input.now).getTime();
  const recent = dayIso(new Date(today - DAY_MS));
  const out: string[] = [];
  for (let d = input.first.getTime(); d <= today; d += DAY_MS) {
    const day = dayIso(new Date(d));
    if (day >= recent || !input.complete.has(day)) out.push(day);
  }
  return out;
}

const NONE: ZoneTotals = { requests: 0, pageViews: 0, bytes: 0, cachedRequests: 0, uniques: 0 };

/**
 * A row for every needed day from the first returned day on, a quiet day as zeros; a day before
 * the first returned one is from before the zone existed and is not stored.
 */
export function zoneRows(input: {
  readonly needed: readonly string[];
  readonly returned: ReadonlyMap<string, ZoneTotals>;
  readonly today: string;
}): ZoneDay[] {
  const earliest = [...input.returned.keys()].sort()[0];
  if (earliest === undefined) return [];
  return input.needed
    .filter((day) => day >= earliest)
    .map((day) => ({
      day,
      ...(input.returned.get(day) ?? NONE),
      complete: day < input.today,
    }));
}
