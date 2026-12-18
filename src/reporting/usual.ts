// R340, R341: the usual of a bucket, the one figure the dashed line, the reading and the peak's
// multiple are measured against. Plain functions: no I/O.
import { DAY_MS } from "../collection/window";
import type { Resolution, Span } from "./range";

/** R340: how many days before a period its buckets look back over when the period before is shorter. */
export const USUAL_DAYS = 28;
/** R340: the fewest same weekdays, hours or months a bar's usual needs; with fewer there is no change. */
export const MIN_SAME = 2;

/** A stored bucket of the period a usual is read from; null: nothing stored or not over yet. */
export interface Bucket {
  readonly key: string;
  readonly value: number | null;
}

/** The mean of the figures; null for none. */
export function meanOf(values: readonly number[]): number | null {
  if (values.length === 0) return null;
  return values.reduce((sum, v) => sum + v, 0) / values.length;
}

/**
 * What makes two buckets the same kind: the weekday of a day (0 is Sunday), the hour of an hour,
 * the month of a month.
 */
export function bucketClass(key: string, resolution: Resolution): string {
  if (resolution === "hour") return key.slice(11, 13);
  if (resolution === "month") return key.slice(5, 7);
  return String(new Date(`${key.slice(0, 10)}T00:00:00Z`).getUTCDay());
}

/**
 * R340: the usual of the bucket `key`: the mean of the same weekday, hour or month among `history`,
 * the whole buckets of the period it is measured against. Null with fewer than `minSame` of them.
 */
export function usualOf(
  key: string,
  resolution: Resolution,
  history: readonly Bucket[],
  minSame: number = MIN_SAME,
): number | null {
  const kind = bucketClass(key, resolution);
  const same: number[] = [];
  for (const b of history) {
    if (b.value !== null && bucketClass(b.key, resolution) === kind) same.push(b.value);
  }
  return same.length < minSame ? null : meanOf(same);
}

/**
 * R340: the span a range's usuals are read from: the period before it, or the 28 days before it
 * when the period before is shorter than that. Null for a range with no period before.
 */
export function usualSpan(range: Span & { readonly previous: Span | null }): Span | null {
  if (range.previous === null) return null;
  const length = range.previous.end.getTime() - range.previous.start.getTime();
  if (length >= USUAL_DAYS * DAY_MS) return range.previous;
  return { start: new Date(range.start.getTime() - USUAL_DAYS * DAY_MS), end: range.start };
}

/** R340: a bar's change against its usual, in percent; null when it has no usual or the usual is 0. */
export function changeOverUsual(value: number, usual: number | null): number | null {
  return usual === null || usual === 0 ? null : ((value - usual) / usual) * 100;
}
