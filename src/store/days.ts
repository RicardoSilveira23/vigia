// Pure conversions between instants, UTC hours and calendar days. No I/O, no clock.

export const HOUR_MS = 3_600_000;
const DAY_MS = 86_400_000;
const DAY_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;

/** The UTC hour an instant falls in, as hours since the epoch. */
export function hourIndex(ms: number): number {
  return Math.floor(ms / HOUR_MS);
}

/** `YYYY-MM-DD` to days since the epoch; throws on anything else. */
export function dayNumber(day: string): number {
  const match = DAY_PATTERN.exec(day);
  if (match === null) throw new RangeError("day must be YYYY-MM-DD");
  const [, y, m, d] = match;
  const ms = Date.UTC(Number(y), Number(m) - 1, Number(d));
  const number = ms / DAY_MS;
  if (dayString(number) !== day) throw new RangeError("day must be a real calendar day");
  return number;
}

/** Days since the epoch to `YYYY-MM-DD`. */
export function dayString(number: number): string {
  return new Date(number * DAY_MS).toISOString().slice(0, 10);
}

const formatters = new Map<string, Intl.DateTimeFormat>();

function formatter(timeZone: string): Intl.DateTimeFormat {
  let found = formatters.get(timeZone);
  if (found === undefined) {
    found = new Intl.DateTimeFormat("en-CA", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    });
    formatters.set(timeZone, found);
  }
  return found;
}

export function isTimeZone(timeZone: string): boolean {
  try {
    formatter(timeZone);
    return true;
  } catch {
    return false;
  }
}

/** The calendar day, `YYYY-MM-DD`, an instant falls on in a time zone. */
export function localDay(ms: number, timeZone: string): string {
  const parts = formatter(timeZone).formatToParts(ms);
  const part = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
  return `${part("year")}-${part("month")}-${part("day")}`;
}

/** The first UTC hour whose start falls on `day` or later in a time zone, as hours since the epoch. */
export function firstHourOf(day: string, timeZone: string): number {
  const number = dayNumber(day);
  // No zone is a whole day off UTC, so the hour lies within a day of the UTC midnight.
  let before = number * 24 - 24;
  let first = number * 24 + 24;
  while (first - before > 1) {
    const middle = Math.floor((before + first) / 2);
    if (dayOfHour(middle, timeZone) < number) before = middle;
    else first = middle;
  }
  return first;
}

/**
 * The day an hourly counter belongs to: the day its start falls on. In a zone whose offset
 * is not a whole hour, an hour that spans midnight counts for the day it starts in.
 */
export function dayOfHour(hour: number, timeZone: string): number {
  return dayNumber(localDay(hour * HOUR_MS, timeZone));
}
