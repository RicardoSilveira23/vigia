// R259: how many hours of a range were not collected, out of how many. `countHoursNotCollected` is a plain function; `hoursNotCollected` only reads the store.

import { HOUR_MS } from "../collection/window";
import { dueEnd } from "./due";
import type { ResolvedRange } from "./range";
import type { ReportingStore } from "./read-store";

export interface HoursNotCollected {
  /** Hours from the first stored hour up to the last due one with no completed run. */
  readonly missing: number;
  /** Every hour of the range, those not yet due included. */
  readonly of: number;
}

/**
 * R259: the hours of `[start, limit)` without a completed run. Hours before the first stored hour
 * are not counted: the site had no collection then, and the page says that in its own words.
 * `of` is every hour of `[start, end)`. `stored` is how many hours are stored from the later of
 * `start` and `firstStored` up to `limit`, the end of the hours that are due.
 */
export function countHoursNotCollected(input: {
  readonly start: Date;
  readonly end: Date;
  readonly limit: Date;
  readonly firstStored: Date | null;
  readonly stored: number;
}): HoursNotCollected {
  const of = Math.max(0, Math.round((input.end.getTime() - input.start.getTime()) / HOUR_MS));
  if (input.firstStored === null) return { missing: 0, of };
  const from = Math.max(input.start.getTime(), input.firstStored.getTime());
  const expected = Math.max(0, Math.round((input.limit.getTime() - from) / HOUR_MS));
  return { missing: Math.max(0, expected - input.stored), of };
}

/**
 * R259: the count for the sites of a page. With several sites the figure is the one of the site
 * that lacks most hours, so the number never claims more than one site's own hours.
 */
export function hoursNotCollected(
  store: ReportingStore,
  sites: readonly string[],
  range: ResolvedRange,
  now: Date,
): HoursNotCollected {
  const limit = new Date(Math.min(range.end.getTime(), dueEnd(now, "hour").getTime()));
  let worst: HoursNotCollected | null = null;
  for (const site of sites) {
    const first = store.earliestHour(site);
    const firstStored = first === null ? null : new Date(Date.parse(first));
    const from = new Date(Math.max(range.start.getTime(), firstStored?.getTime() ?? 0));
    const stored = from < limit ? (store.hourlyTotal(site, from, limit)?.hours ?? 0) : 0;
    const found = countHoursNotCollected({
      start: range.start,
      end: range.end,
      limit,
      firstStored,
      stored,
    });
    if (worst === null || found.missing > worst.missing) worst = found;
  }
  if (worst !== null && worst.missing === 0) {
    // No gap after the first stored hour: the hours not collected are those before it.
    let before = 0;
    for (const site of sites) {
      const first = store.earliestHour(site);
      if (first === null) continue;
      before = Math.max(before, hoursBefore(range.start, new Date(Date.parse(first)), limit));
    }
    return { missing: before, of: worst.of };
  }
  return worst ?? countHoursNotCollected({ ...range, limit, firstStored: null, stored: 0 });
}

/** R259: the due hours of a range that lie before a site's first stored hour. */
export function hoursBefore(start: Date, firstStored: Date, limit: Date): number {
  const until = Math.min(firstStored.getTime(), limit.getTime());
  return Math.max(0, Math.round((until - start.getTime()) / HOUR_MS));
}
