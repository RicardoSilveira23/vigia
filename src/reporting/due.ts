// Plain function: no I/O. The one rule for what has to be stored by now (R39).
import { DAY_MS, floorDay, floorHour, HOUR_MS } from "../collection/window";

/**
 * The end, not included, of the units that must be stored by `now`. Collection runs hourly and
 * fetches a day when the next run finds it ended, so the last two hours and the last two days are
 * not yet due. The status page and the traffic pages both read this.
 */
export function dueEnd(now: Date, unit: "hour" | "day"): Date {
  return unit === "hour"
    ? new Date(floorHour(now).getTime() - HOUR_MS)
    : new Date(floorDay(now).getTime() - DAY_MS);
}

/**
 * R333, R338: the end, not included, of the whole UTC days a figure or a list may count: the start
 * of today. Yesterday is whole from 00:00 UTC; until a run has stored it, it is incomplete, not
 * missing. Today is never counted.
 */
export function wholeDayEnd(now: Date): Date {
  return floorDay(now);
}
