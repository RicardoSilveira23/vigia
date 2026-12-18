// R266, R340: visits so far today (UTC) against the mean of the same hours of the 28 days before.
// The rules are plain functions with no I/O; `readTodaySoFar` only reads, through the store interface.
import { DAY_MS, floorDay, floorHour, HOUR_MS } from "../collection/window";
import type { ReportingStore } from "./read-store";
import { meanOf } from "./usual";

/** R340: how many preceding days the usual figure looks back over. */
export const LOOKBACK_DAYS = 28;
/** R340: the fewest such days a usual figure needs; with fewer, today's figure stands alone. */
export const MIN_DAYS = 7;

export interface TodaySoFar {
  /** Visits in the whole hours of today that have ended. */
  readonly visits: number;
  /** The hour those figures run to, 0 to 23: today's hours before it are counted. */
  readonly hour: number;
  /** The mean of the same hours on the preceding days; null with fewer than `MIN_DAYS` days. */
  readonly usual: number | null;
  /** The percentage of today's figure over the usual one; null when there is no usual figure or it is 0. */
  readonly change: number | null;
}

/**
 * R340: today's figure against the mean of `days`, the same figure on each preceding day that
 * has it. With fewer than `MIN_DAYS` days the figure stands alone.
 */
export function compareToday(visits: number, hour: number, days: readonly number[]): TodaySoFar {
  const usual = days.length < MIN_DAYS ? null : meanOf(days);
  const change = usual === null || usual === 0 ? null : ((visits - usual) / usual) * 100;
  return { visits, hour, usual, change };
}

/** `12:00 UTC`: the hour a figure runs to. */
export function hourLabel(hour: number): string {
  return `${String(hour).padStart(2, "0")}:00 UTC`;
}

/**
 * R266: the visits of all `sites` in the whole hours of today (UTC) that have ended, and the same
 * hours of each of the 28 days before. A site counts on a day only when every one of those hours
 * is stored for it. Null when no hour of today has ended yet.
 */
export function readTodaySoFar(
  store: ReportingStore,
  sites: readonly string[],
  now: Date,
  /** The count summed: visits, or page views for a band that shows them. */
  key: "visits" | "pageViews" = "visits",
): TodaySoFar | null {
  const start = floorDay(now);
  const end = floorHour(now);
  const hours = Math.round((end.getTime() - start.getTime()) / HOUR_MS);
  if (hours === 0) return null;
  const from = new Date(start.getTime() - LOOKBACK_DAYS * DAY_MS);
  // One figure per site and day: visits of the first `hours` hours, kept only when all are stored.
  const days = new Map<string, number>();
  let today = 0;
  for (const site of sites) {
    const stored = new Map<string, { visits: number; hours: number }>();
    for (const row of store.hourlySeries(site, from, end, 20)) {
      const day = row.key.slice(0, 10);
      const hour = Number(row.key.slice(11, 13));
      const sum = stored.get(day) ?? { visits: 0, hours: 0 };
      if (hour < hours) {
        sum.visits += row[key];
        sum.hours += 1;
      }
      stored.set(day, sum);
    }
    const todayKey = start.toISOString().slice(0, 10);
    for (const [day, sum] of stored) {
      if (day === todayKey) today += sum.visits;
      else if (sum.hours === hours) days.set(day, (days.get(day) ?? 0) + sum.visits);
    }
  }
  return compareToday(today, hours, [...days.values()]);
}
