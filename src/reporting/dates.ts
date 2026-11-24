// R140: the one place that writes a date or a time as text. English short names are written out
// here, so nothing depends on a locale at run time, and every day stays a UTC day (no shift to
// local time). Plain functions: no I/O. Each `time*` function returns a `<time>` element whose
// `datetime` holds the ISO form; the text between the tags is the reader's form.
import { html, type SafeHtml } from "./escape";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

interface Parts {
  readonly year: number;
  readonly month: number;
  readonly day: number;
  readonly weekday: number;
  readonly time: string;
}

/** `2026-11-11`, `2026-11-11T18:22:00Z` or `2026-11-11 18:22`; null when it is none of them. */
function partsOf(iso: string): Parts | null {
  const m = /^(\d{4})-(\d{2})(?:-(\d{2})(?:[T ](\d{2}:\d{2}))?)?/.exec(iso);
  if (m === null) return null;
  const [year, month, day] = [Number(m[1]), Number(m[2]), Number(m[3] ?? 1)];
  const at = new Date(Date.UTC(year, month - 1, day));
  // A day that rolls over (31 Feb, day 0) or a time past 23:59 is no date.
  const [hh, mm] = (m[4] ?? "00:00").split(":").map(Number);
  if (at.getUTCMonth() !== month - 1 || at.getUTCDate() !== day) return null;
  if ((hh ?? 0) > 23 || (mm ?? 0) > 59) return null;
  return { year, month, day, weekday: at.getUTCDay(), time: m[4] ?? "00:00" };
}

/** The text of a value that is no date, unchanged: a label is never lost for a parse. */
function orRaw(iso: string, write: (p: Parts) => string): string {
  const p = partsOf(iso);
  return p === null ? iso : write(p);
}

const dayMonth = (p: Parts) => `${p.day} ${MONTHS[p.month - 1]}`;

/** `11 Nov 2026`. */
export function formatDay(iso: string): string {
  return orRaw(iso, (p) => `${dayMonth(p)} ${p.year}`);
}

/** `11 Nov`: a day whose year is written once, further on. */
export function formatDayShort(iso: string): string {
  return orRaw(iso, dayMonth);
}

/** `Wed 11 Nov`, or `Wed 11 Nov 2026` with `withYear`: a day in a chart reading. */
export function formatWeekday(iso: string, withYear = false): string {
  return orRaw(iso, (p) => `${WEEKDAYS[p.weekday]} ${dayMonth(p)}${withYear ? ` ${p.year}` : ""}`);
}

/** `Nov 2026`. */
export function formatMonth(iso: string): string {
  return orRaw(iso, (p) => `${MONTHS[p.month - 1]} ${p.year}`);
}

/** `18:22 UTC`. */
export function formatTime(iso: string): string {
  return orRaw(iso, (p) => `${p.time} UTC`);
}

/** `Wed 11 Nov, 18:00`: an hour bucket in a chart reading (the year follows with `withYear`). */
export function formatHourBucket(iso: string, withYear = false): string {
  return orRaw(iso, (p) => `${formatWeekday(iso, withYear)}, ${p.time}`);
}

/** `11 Nov 2026, 18:22 UTC`: a moment with its date. */
export function formatMoment(iso: string): string {
  return orRaw(iso, (p) => `${dayMonth(p)} ${p.year}, ${p.time} UTC`);
}

/** The ISO form kept in `datetime`: a day, a month or a minute-precise moment (no milliseconds). */
function isoOf(iso: string): string {
  const p = partsOf(iso);
  if (p === null) return iso;
  if (/^\d{4}-\d{2}$/.test(iso))
    return `${String(p.year).padStart(4, "0")}-${String(p.month).padStart(2, "0")}`;
  const day = `${String(p.year).padStart(4, "0")}-${String(p.month).padStart(2, "0")}-${String(p.day).padStart(2, "0")}`;
  return /^\d{4}-\d{2}-\d{2}[T ]/.test(iso) ? `${day}T${p.time}Z` : day;
}

/** The element: its text is the reader's form, its `datetime` the ISO form. */
function wrap(iso: string, text: string | SafeHtml): SafeHtml {
  return html`<time datetime="${isoOf(iso)}">${text}</time>`;
}

/** `<time>11 Nov 2026</time>`. */
export function timeDay(iso: string): SafeHtml {
  return wrap(iso, formatDay(iso));
}

/** `<time>11 Nov</time>`. */
export function timeDayShort(iso: string): SafeHtml {
  return wrap(iso, formatDayShort(iso));
}

/** `<time>11 Nov 2026, 18:22 UTC</time>`. */
export function timeMoment(iso: string): SafeHtml {
  return wrap(iso, formatMoment(iso));
}

/** `<time datetime="2026-11">Nov 2026</time>`, or a text in the given form for a bucket key. */
export function timeAs(iso: string, text: string | SafeHtml): SafeHtml {
  return wrap(iso, text);
}

/**
 * R96: two days, both included, as `24 Oct to 22 Nov 2026`: the year is written once, at the end,
 * when both fall in one year. One day reads as that day alone.
 */
export function daySpan(from: string, to: string): SafeHtml {
  if (from === to) return timeDay(from);
  const [a, b] = [partsOf(from), partsOf(to)];
  const sameYear = a !== null && b !== null && a.year === b.year;
  return html`${sameYear ? timeDayShort(from) : timeDay(from)} to ${timeDay(to)}`;
}

/**
 * Two moments as `22 Nov, 19:00 to 23 Nov 2026, 18:00 UTC`: the year once, at the end, when both
 * share it, and "UTC" once, after the last. Each end is its own `time` element.
 */
export function momentSpan(from: string, to: string): SafeHtml {
  const [a, b] = [partsOf(from), partsOf(to)];
  if (a === null || b === null) return html`${timeMoment(from)} to ${timeMoment(to)}`;
  const first =
    a.year === b.year ? `${dayMonth(a)}, ${a.time}` : `${dayMonth(a)} ${a.year}, ${a.time}`;
  return html`${timeAs(from, first)} to ${timeAs(to, `${dayMonth(b)} ${b.year}, ${b.time} UTC`)}`;
}

/** A stored key of a day (`2026-11-11`), a month (`2026-11`) or an hour, in the reader's form. */
export function formatKey(key: string): string {
  if (/^\d{4}-\d{2}$/.test(key)) return formatMonth(key);
  return /^\d{4}-\d{2}-\d{2}$/.test(key) ? formatDay(key) : formatMoment(key);
}

/** The same, in a `time` element. */
export function timeKey(key: string): SafeHtml {
  return wrap(key, formatKey(key));
}
