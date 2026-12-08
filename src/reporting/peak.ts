// R271: the peak of the Traffic chart: the largest bucket when it is at least 3 times the median
// bucket, the multiple that tags it, and the page and referrer the line under the chart names.
// Plain functions: no I/O.
import { timeAs } from "./dates";
import { html, type SafeHtml } from "./escape";
import { formatNumber, type Point } from "./series";
import { median } from "./speed";

/** R271: the largest bucket is a peak from this many times the median bucket. */
export const PEAK_RATIO = 3;

export interface Peak {
  /** The index of the bucket in the points. */
  readonly index: number;
  readonly value: number;
  /** The median of the buckets that have a figure. */
  readonly median: number;
  /** The whole multiple of the median that the tag shows: 6 for 5.6 times. */
  readonly multiple: number;
}

/**
 * R271: the peak of the points, or null. Only a bucket with a figure that is over counts, in the
 * median as well as for the peak (`open` is the bucket not over yet). The largest must be at least
 * 3 times the median; a median of 0 gives no multiple, so a range that is zero but for one bucket
 * has no peak. The first of equal largest buckets is the peak.
 */
export function findPeak(points: readonly Point[], open: number): Peak | null {
  const values: number[] = [];
  let at = -1;
  for (const [i, p] of points.entries()) {
    if (p.pending || p.value === null || i === open) continue;
    values.push(p.value);
    if (at < 0 || p.value > (points[at]?.value ?? 0)) at = i;
  }
  const largest = points[at]?.value;
  const usual = median(values);
  if (largest === undefined || largest === null || usual === null || usual <= 0) return null;
  if (largest < PEAK_RATIO * usual) return null;
  return { index: at, value: largest, median: usual, multiple: Math.round(largest / usual) };
}

/** A page of the peak bucket: its page views there and its median over the buckets of the range. */
export interface PageFigure {
  readonly path: string;
  readonly now: number;
  readonly usual: number;
}

/**
 * R271: the page that gained most: the largest rise over its own median; a page that did not rise
 * is none. Equal rises go to the page with more views, then to the path that sorts first.
 */
export function pickPage(pages: readonly PageFigure[]): PageFigure | null {
  let best: PageFigure | null = null;
  for (const p of pages) {
    const gain = p.now - p.usual;
    if (gain <= 0) continue;
    if (best === null) {
      best = p;
      continue;
    }
    const held = best.now - best.usual;
    if (
      gain > held ||
      (gain === held && (p.now > best.now || (p.now === best.now && p.path < best.path)))
    ) {
      best = p;
    }
  }
  return best;
}

/** R271: the referrer with most page views on the day; the first by name among equals; null for none. */
export function pickReferrer(
  referrers: readonly { readonly name: string; readonly views: number }[],
): string | null {
  let best: { readonly name: string; readonly views: number } | null = null;
  for (const r of referrers) {
    if (r.views <= 0) continue;
    if (best === null || r.views > best.views || (r.views === best.views && r.name < best.name)) {
      best = r;
    }
  }
  return best === null ? null : best.name;
}

/** The median of the figures of a page over the days given, a day it is not listed counting as 0. */
export function usualOf(
  days: readonly string[],
  counts: ReadonlyMap<string, number> | undefined,
): number {
  return median(days.map((day) => counts?.get(day) ?? 0)) ?? 0;
}

/** What the line under the chart says. */
export interface PeakWords {
  readonly point: Point;
  readonly peak: Peak;
  /** What the figure counts: "visits" or "page views". */
  readonly noun: string;
  /** "day" or "hour": the bucket the chart draws. */
  readonly unit: string;
  readonly page: PageFigure | null;
  /** The top referrer of the day; null at per hour, where it is not said. */
  readonly referrer: string | null;
}

/**
 * R271: the one line under the chart: the bucket, its figure against the median, the page that
 * gained most with its figure and its median, and the day's top referrer. Pages are stored per
 * day, so for a peak hour their figures are the day's, and the line says so.
 */
export function renderPeakLine(w: PeakWords): SafeHtml {
  const { point, peak, page, referrer } = w;
  const hourly = w.unit === "hour";
  const lead = html`<strong>${timeAs(point.key, point.label)}</strong>: ${formatNumber(peak.value)} ${w.noun} against a usual ${formatNumber(Math.round(peak.median))}.`;
  const went =
    page === null
      ? null
      : html` Most of the rise went to ${page.path} (${formatNumber(page.now)} page views${hourly ? " that day" : ""}, usually ${formatNumber(Math.round(page.usual))}${hourly ? " a day" : ""})`;
  const from = referrer === null ? null : html`came from <strong>${referrer}</strong>`;
  let tail: SafeHtml | null;
  if (went === null) tail = from === null ? null : html` It ${from}.`;
  else tail = html`${from === null ? null : html`, and ${from}`}.`;
  return html`<p class="peak-line">${lead}${went}${tail}</p>`;
}
