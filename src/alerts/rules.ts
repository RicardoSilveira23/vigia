// When something is raised and when it may be sent (R453 to R456a). Plain functions: no I/O, no
// clock; the time and the instance's time zone are passed in.
import { formatTime } from "../reporting/ui/format";
import { type AlertDevice, dayNumber, type KeptAlert, localDay } from "../store";

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
/** How often a pass runs (R457). */
export const PASS_MS = 5 * MINUTE;
/** Nothing older is sent (R455). */
export const MAX_AGE_MS = DAY;
const QUIET_FROM = 22;
const QUIET_TO = 8;
const WEEKLY_HOUR = 19;
/** The days before today that are compared with it: the last 4 same weekdays (R454). */
export const WEEKDAYS_BACK = [7, 14, 21, 28] as const;
const BUSY_TIMES = 3;
const BUSY_LEAST = 30;

// 1 January 1970 was a Thursday.
const WEEKDAYS = [
  "Thursday",
  "Friday",
  "Saturday",
  "Sunday",
  "Monday",
  "Tuesday",
  "Wednesday",
] as const;

/** The weekday of a `YYYY-MM-DD` day. */
export function weekdayOf(day: string): string {
  return WEEKDAYS[dayNumber(day) % 7] as string;
}

const hourOf = (at: number, timeZone: string) => Number(formatTime(at, timeZone).slice(0, 2));

/** From 22:00 to 08:00 on the instance's clock (R455). */
export function isQuiet(at: number, timeZone: string): boolean {
  const hour = hourOf(at, timeZone);
  return hour >= QUIET_FROM || hour < QUIET_TO;
}

/** The instant the next quiet hours begin; `at` itself when they have. */
export function quietFrom(at: number, timeZone: string): number {
  // Read from the clock quarter by quarter, since a clock change can skip 22:00 or repeat it. Every
  // zone is a whole number of quarters off UTC.
  const quarter = 15 * MINUTE;
  let next = at;
  while (!isQuiet(next, timeZone)) next = (Math.floor(next / quarter) + 1) * quarter;
  return next;
}

/**
 * How long a push service may keep a message sent at `now`: until it is 24 hours old or the quiet
 * hours begin, whichever is first (R455). Null when it must not be sent at `now`.
 */
export function ttlSeconds(raisedAt: number, now: number, timeZone: string): number | null {
  const age = now - raisedAt;
  // Raised after now: the clock was set back since.
  if (age < 0 || age >= MAX_AGE_MS || isQuiet(now, timeZone)) return null;
  const end = Math.min(raisedAt + MAX_AGE_MS, quietFrom(now, timeZone));
  return Math.floor((end - now) / 1000);
}

/** Whether the weekly summary is raised at this time: Sunday from 19:00 to midnight (R453). */
export function isWeeklyTime(at: number, timeZone: string): boolean {
  return weekdayOf(localDay(at, timeZone)) === "Sunday" && hourOf(at, timeZone) >= WEEKLY_HOUR;
}

/** The median of the visits on the last 4 same weekdays; null when fewer were counted (R454). */
export function usualOf(visits: readonly number[]): number | null {
  if (visits.length < WEEKDAYS_BACK.length) return null;
  const [, low = 0, high = 0] = [...visits].sort((a, b) => a - b);
  return (low + high) / 2;
}

/** Whether today's visits make a busy day (R454). */
export function isBusy(visits: number, usual: number): boolean {
  return visits >= BUSY_LEAST && visits >= BUSY_TIMES * usual;
}

/**
 * Whether an alert is still to be sent to a device: not done, not emptied since, and raised neither
 * before the device was added nor before the kind was switched on (R456a).
 */
export function isOwed(alert: KeptAlert, device: AlertDevice): boolean {
  const since = device.since[alert.kind];
  return (
    since !== null &&
    alert.body !== "" &&
    alert.raisedAt >= since &&
    alert.raisedAt >= device.addedAt &&
    !alert.doneFor.includes(device.id)
  );
}

/**
 * How long to wait for the next pass: until a second past the next 5 minutes of the clock, so that
 * what is due at 19:00 comes at 19:00. The second is for a timer that fires a little early.
 */
export function nextPassIn(now: number): number {
  return PASS_MS - (now % PASS_MS) + 1000;
}

/** The same after the pass at a start, which is off the clock's marks: never nearer than 5 minutes (R457). */
export function secondPassIn(now: number): number {
  const wait = nextPassIn(now);
  return wait < PASS_MS ? wait + PASS_MS : wait;
}
