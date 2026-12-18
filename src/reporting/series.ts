// Plain functions: no I/O. Buckets stored rows into points; a bucket with no row is a gap, not zero (R39).
import { hourIso } from "../collection/store";
import { DAY_MS, HOUR_MS } from "../collection/window";
import { formatHourBucket, formatMonth, formatWeekday } from "./dates";
import { html, type SafeHtml } from "./escape";
import type { Resolution, Span } from "./range";
import { plain } from "./terms";

export interface Point {
  /** `2024-01-15T03:00:00Z`, `2024-01-15` or `2024-01`. */
  readonly key: string;
  readonly label: string;
  /** R140: the bucket as an axis tick writes it, never with the year; the label is used when absent. */
  readonly tick?: string;
  /** Null: nothing stored for this bucket. */
  readonly value: number | null;
  /** R41: a sampled day lies in this bucket. */
  readonly estimate: boolean;
  /** R39: some, not all, of the hours that are due in this bucket are stored. */
  readonly partial: boolean;
  /** R39: the whole bucket lies at or after the last whole hour: not collected yet, not a gap. */
  readonly pending: boolean;
  /**
   * R69: a day was stored but its list does not hold the value. Not zero and not no data; the
   * value is null. Set by the path view only.
   */
  readonly unlisted?: boolean;
}

export const NO_DATA = plain("noData");
export const NOT_YET = plain("notYetCollected");
export const NOT_LISTED = plain("notListed");
const ESTIMATE = plain("estimate");
const INCOMPLETE = plain("incomplete");

/** The class of the mark that stands for "incomplete" in a page's markup. */
export const INCOMPLETE_CLASS = "mark-incomplete";

/**
 * Where a figure is visible text, "incomplete" is a half-filled circle; the words stay for readers
 * of text only. Markup never goes into an attribute: attributes take the word (`markedText`).
 */
const INCOMPLETE_ICON = html`<svg aria-hidden="true" focusable="false" viewBox="0 0 12 12" width="12" height="12"><circle cx="6" cy="6" r="4.5"/><path d="M6 1.5a4.5 4.5 0 0 1 0 9z"/></svg>`;

export const INCOMPLETE_MARK: SafeHtml = html`<span class="mark-incomplete" title="Incomplete: some hours or days were not collected">${INCOMPLETE_ICON}<span class="visually-hidden"> (${INCOMPLETE})</span></span>`;

/** The icon alone, for the page's note: the words beside it say what it means. */
export const INCOMPLETE_ICON_ONLY: SafeHtml = html`<span class="mark-incomplete" aria-hidden="true">${INCOMPLETE_ICON}</span>`;

/** Text only: a figure with its marks as words, for an attribute, a title or a readout: "~12 (estimate, incomplete)". */
export function markedText(text: string, estimate: boolean, partial: boolean): string {
  if (estimate) return `~${text} (${partial ? `${ESTIMATE}, ${INCOMPLETE}` : ESTIMATE})`;
  return partial ? `${text} (${INCOMPLETE})` : text;
}

/** HTML: the estimate mark as words, the incomplete mark as the icon: "~12 (estimate)" and the icon. */
export function markedHtml(text: string, estimate: boolean, partial: boolean): SafeHtml {
  return html`${estimate ? `~${text} (${ESTIMATE})` : text}${partial ? INCOMPLETE_MARK : null}`;
}

const KEY_LENGTH: Readonly<Record<Resolution, number>> = { hour: 20, day: 10, month: 7 };

/** The length of a bucket key, which is what the store groups by. */
export function keyLength(resolution: Resolution): number {
  return KEY_LENGTH[resolution];
}

/**
 * R140: a bucket as a reader writes it: "Wed 11 Nov, 18:00", "Wed 11 Nov", "Nov 2026". The year
 * follows a day or an hour when the buckets of a chart reach into more than one year.
 */
export function labelOf(key: string, resolution: Resolution, withYear = false): string {
  if (resolution === "hour") return formatHourBucket(key, withYear);
  return resolution === "day" ? formatWeekday(key, withYear) : formatMonth(key);
}

/** Whether the buckets from `start` up to, not including, `end` lie in more than one year. */
export function spansYears(span: Span): boolean {
  return span.start.getUTCFullYear() !== new Date(span.end.getTime() - 1).getUTCFullYear();
}

/** Every bucket key from `start` up to, not including, `end`, oldest first. */
export function bucketKeys(span: Span, resolution: Resolution): string[] {
  const keys: string[] = [];
  const [from, to] = [span.start.getTime(), span.end.getTime()];
  if (resolution === "month") {
    let year = span.start.getUTCFullYear();
    let month = span.start.getUTCMonth();
    while (Date.UTC(year, month, 1) < to) {
      keys.push(`${String(year).padStart(4, "0")}-${String(month + 1).padStart(2, "0")}`);
      month++;
      if (month === 12) {
        month = 0;
        year++;
      }
    }
    return keys;
  }
  const step = resolution === "hour" ? HOUR_MS : DAY_MS;
  for (let t = from; t < to; t += step) {
    const iso = hourIso(new Date(t));
    keys.push(resolution === "hour" ? iso : iso.slice(0, 10));
  }
  return keys;
}

/** The hours a bucket should hold within `[from, to)`: whole hours, none when `to` is not after `from`. */
export function expectedHours(key: string, resolution: Resolution, from: Date, to: Date): number {
  let start: number;
  let end: number;
  if (resolution === "hour") {
    start = Date.parse(key);
    end = start + HOUR_MS;
  } else if (resolution === "day") {
    start = Date.parse(`${key}T00:00:00Z`);
    end = start + DAY_MS;
  } else {
    const [year, month] = [Number(key.slice(0, 4)), Number(key.slice(5, 7))];
    start = Date.UTC(year, month - 1, 1);
    end = Date.UTC(year, month, 1);
  }
  const hours = (Math.min(end, to.getTime()) - Math.max(start, from.getTime())) / HOUR_MS;
  return Math.max(0, Math.round(hours));
}

/** A month the range start or end cuts: its figure covers only part of the month. */
function monthIsCut(key: string, span: Span): boolean {
  const [year, month] = [Number(key.slice(0, 4)), Number(key.slice(5, 7))];
  return (
    Date.UTC(year, month - 1, 1) < span.start.getTime() ||
    Date.UTC(year, month, 1) > span.end.getTime()
  );
}

/**
 * `values` and `hours` (the stored hours behind each value) by bucket key; `estimateDays` are
 * `YYYY-MM-DD` days built from sampled rows. With `dueEnd` (the last whole hour), a bucket with
 * fewer stored hours than are due is partial, and one with none due is pending.
 */
export function buildPoints(
  span: Span,
  resolution: Resolution,
  values: ReadonlyMap<string, number>,
  estimateDays: ReadonlySet<string>,
  hours?: ReadonlyMap<string, number>,
  dueEnd?: Date,
): Point[] {
  const length = resolution === "month" ? 7 : 10;
  const prefixes = new Set([...estimateDays].map((d) => d.slice(0, length)));
  const limit =
    dueEnd === undefined ? span.end : new Date(Math.min(span.end.getTime(), dueEnd.getTime()));
  const withYear = spansYears(span);
  return bucketKeys(span, resolution).map((key) => {
    const value = values.get(key);
    const cut = resolution === "month" && monthIsCut(key, span);
    const expected =
      hours === undefined ? undefined : expectedHours(key, resolution, span.start, limit);
    const stored = hours?.get(key);
    return {
      key,
      label: labelOf(key, resolution, withYear),
      tick: labelOf(key, resolution),
      value: value === undefined ? null : value,
      estimate: prefixes.has(key.slice(0, length)),
      partial:
        value !== undefined &&
        (cut || (expected !== undefined && stored !== undefined && stored < expected)),
      pending: value === undefined && expected === 0,
    };
  });
}

/** The buckets of a series that are over: the index of the first one that is not, or the length. */
export function finishedCount(
  points: readonly Point[],
  range: Span & { readonly resolution: Resolution },
  limit: Date,
): number {
  const open = points.findIndex(
    (p) =>
      expectedHours(p.key, range.resolution, range.start, range.end) >
      expectedHours(p.key, range.resolution, range.start, limit),
  );
  return open < 0 ? points.length : open;
}

/** Fixed grouping, whatever the locale. */
export function formatNumber(value: number): string {
  return String(Math.trunc(value)).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
}

/** R39, R41: a gap reads "no data", never 0; an estimate carries its mark; an incomplete one says so. */
export function formatValue(value: number | null, estimate: boolean, partial = false): string {
  if (value === null) return NO_DATA;
  return markedText(formatNumber(value), estimate, partial);
}

/** `formatValue` for visible text: the incomplete mark is the icon. */
export function formatValueHtml(
  value: number | null,
  estimate: boolean,
  partial = false,
): SafeHtml {
  return value === null ? html`${NO_DATA}` : markedHtml(formatNumber(value), estimate, partial);
}

/** Like `formatPoint` for a figure that is not an integer count: `text` writes the number. */
export function formatPointWith(point: Point, text: (value: number) => string): string {
  if (point.pending) return NOT_YET;
  if (point.unlisted === true) return NOT_LISTED;
  if (point.value === null) return NO_DATA;
  return markedText(text(point.value), point.estimate, point.partial);
}

export function formatPoint(point: Point): string {
  if (point.unlisted === true) return NOT_LISTED;
  return point.pending ? NOT_YET : formatValue(point.value, point.estimate, point.partial);
}

export type MeasureKey = "visits" | "pageViews" | "requests" | "bytes";
type Sums = Readonly<Record<MeasureKey, number>>;

export interface HourFigures extends Sums {
  /** `2024-01-15T03:00:00Z`. */
  readonly key: string;
}

export interface Paired {
  /** The hours of the current range that are due. */
  readonly dueUnits: number;
  /** The due hours stored in both ranges, at the same offset from each start. */
  readonly pairs: number;
  readonly current: Sums;
  readonly previous: Sums;
}

const MEASURE_KEYS = ["visits", "pageViews", "requests", "bytes"] as const;

/**
 * R29: unit i of the current range is paired with unit i of the preceding one, `shiftMs` (the
 * distance between the two starts) earlier. Only hours stored in both enter the sums.
 */
export function pairHours(
  current: readonly HourFigures[],
  previous: readonly HourFigures[],
  shiftMs: number,
  dueUnits: number,
): Paired {
  const earlier = new Map(previous.map((r) => [hourIso(new Date(Date.parse(r.key) + shiftMs)), r]));
  const now = { visits: 0, pageViews: 0, requests: 0, bytes: 0 };
  const then = { visits: 0, pageViews: 0, requests: 0, bytes: 0 };
  let pairs = 0;
  for (const row of current) {
    const other = earlier.get(row.key);
    if (other === undefined) continue;
    pairs++;
    for (const m of MEASURE_KEYS) {
      now[m] += row[m];
      then[m] += other[m];
    }
  }
  return { dueUnits, pairs, current: now, previous: then };
}

/**
 * R29: the change over the paired units. Words when there is no earlier figures, or when fewer than
 * half of the due units pair up; `partial` is true when any due unit was left out.
 */
export function pairedChange(
  paired: Paired,
  measure: MeasureKey,
  hasCurrent: boolean,
  hasEarlier: boolean,
): { readonly text: string; readonly value: ChangeValue; readonly partial: boolean } {
  const words = (text: string) => ({ text, value: text, partial: false });
  if (!hasEarlier) return words("no earlier figures");
  if (!hasCurrent) return words(NO_DATA);
  if (paired.pairs === 0 || paired.pairs * 2 < paired.dueUnits) return words("incomplete data");
  const [now, before] = [paired.current[measure], paired.previous[measure]];
  return {
    text: changeText(now, before),
    value: changeValue(now, before),
    partial: paired.pairs < paired.dueUnits,
  };
}

/** R29, R41: a percentage says when it rests on an estimate or leaves out due units. */
export function markChange(text: string, estimate: boolean, partial: boolean): string {
  if (!/^[+-]?\d/.test(text)) return text;
  return markedText(text, estimate, partial);
}

/** The change of a figure: a percentage, or the words that stand in place of one. */
export type ChangeValue = number | string;

/** R29: the change against the preceding range; a number is the unrounded percentage. */
export function changeValue(
  current: number | null,
  previous: number | null,
  incomplete = false,
): ChangeValue {
  if (previous === null) return "no earlier figures";
  if (incomplete) return "incomplete data";
  if (previous === 0) return "n/a";
  if (current === null) return NO_DATA;
  return ((current - previous) / previous) * 100;
}

/** R29: the change against the preceding range, as text. */
export function changeText(
  current: number | null,
  previous: number | null,
  incomplete = false,
): string {
  const value = changeValue(current, previous, incomplete);
  if (typeof value === "string") return value;
  const text = Math.abs(value).toFixed(1);
  if (text === "0.0") return "0.0%";
  return `${value > 0 ? "+" : "-"}${text}%`;
}
