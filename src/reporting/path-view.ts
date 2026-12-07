// A site's Traffic tab narrowed to one path: its page views, their change against the preceding
// range, its share of the site and the daily bars (R68, R69, R121, R122). Only reads.
import { dayIso } from "../collection/store";
import { DAY_MS, floorDay } from "../collection/window";
import { dayWindow } from "./breakdowns";
import { renderChange } from "./change-mark";
import { axisTop, countAxis } from "./chart";
import { formatWeekday, timeAs, timeDayShort } from "./dates";
import { html, type SafeHtml } from "./escape";
import { readListing } from "./pages-list";
import { pathChangeValue } from "./path-changes";
import type { ResolvedRange, Span } from "./range";
import type { ReportingStore, ValueDay } from "./read-store";
import {
  bucketKeys,
  formatNumber,
  formatPointWith,
  INCOMPLETE_MARK,
  labelOf,
  NO_DATA,
  NOT_LISTED,
  NOT_YET,
  type Point,
  spansYears,
} from "./series";
import { plain } from "./terms";

/** The two stored sources of a path, in the order of the Pages list's columns. */
const SOURCES = [{ name: "path" }, { name: "browser_path" }] as const;

export const NO_PATH_DATA = "This path has no data.";
export const NO_PATH_LISTED =
  "This path has no data. It is not listed on any day stored for this range or the one before.";
export const NOT_LISTED_READING = "Not listed: the page was outside the day's top 200";
export const PATH_NOTE =
  "Cloudflare counts referrers and countries for the whole site only, so they are not shown per page.";
export const BARS_HEIGHT = 240;

type Days = ReadonlyMap<string, ValueDay>;

/** `count` whole days from `from` (`YYYY-MM-DD`), oldest first. */
function daysFrom(from: string, count: number): string[] {
  const start = Date.parse(`${from}T00:00:00Z`);
  return Array.from({ length: count }, (_, i) => dayIso(new Date(start + i * DAY_MS)));
}

interface Sum {
  /** Complete days stored among the days summed. */
  readonly complete: number;
  /** Of those, the days whose list holds the path. */
  readonly listed: number;
  readonly total: number;
  /** A day that counts was built from sampled rows (R41). */
  readonly sampled: boolean;
}

function sumOf(days: Days, list: readonly string[]): Sum {
  let [complete, listed, total, sampled] = [0, 0, 0, false];
  for (const day of list) {
    const entry = days.get(day);
    if (entry === undefined) continue;
    complete++;
    if (entry.n === null) continue;
    listed++;
    total += entry.n;
    sampled ||= entry.sampled;
  }
  return { complete, listed, total, sampled };
}

/** R69: no complete day reads "no data"; complete days without the path read "not listed". */
function figureOf(
  sum: Sum,
  partial: boolean,
): { readonly number: string; readonly estimate: boolean; readonly partial: boolean } {
  if (sum.complete === 0) return { number: NO_DATA, estimate: false, partial: false };
  if (sum.listed === 0) return { number: NOT_LISTED, estimate: false, partial: false };
  const text = formatNumber(sum.total);
  return { number: sum.sampled ? `~${text}` : text, estimate: sum.sampled, partial };
}

/** R68: the change of the path's sum against the preceding window of as many days. */
function changeOf(now: Sum, before: Sum, partial: boolean, figurePartial: boolean): SafeHtml {
  if (before.complete === 0) return renderChange("no earlier data");
  if (now.complete === 0) return renderChange(NO_DATA);
  if (now.listed === 0 && before.listed === 0) return renderChange(NOT_LISTED);
  // The same words as the Pages list and the overview: a path not listed before is new, one not
  // listed now has dropped to zero.
  return renderChange(pathChangeValue(now.total, before.total), {
    estimate: now.sampled || before.sampled,
    partial,
    // The figure beside it already carries the icon when both are incomplete.
    figurePartial,
  });
}

/**
 * The points of a span, one per UTC day or month: a due day with no stored day is no data, one
 * stored without the path is not listed, one not due yet is pending. A month adds its listed days
 * and is partial when a due day is missing or unlisted, or when the span cuts it (R39, R41, R69).
 */
function pathPoints(span: Span, resolution: "day" | "month", days: Days, dueDay: string): Point[] {
  const first = floorDay(span.start);
  const withYear = spansYears({ start: first, end: span.end });
  return bucketKeys({ start: first, end: span.end }, resolution).map((key) => {
    const [from, end] =
      resolution === "day"
        ? [Date.parse(`${key}T00:00:00Z`), Date.parse(`${key}T00:00:00Z`) + DAY_MS]
        : [
            Date.UTC(Number(key.slice(0, 4)), Number(key.slice(5, 7)) - 1, 1),
            Date.UTC(Number(key.slice(0, 4)), Number(key.slice(5, 7)), 1),
          ];
    const inside = [];
    for (
      let t = Math.max(from, first.getTime());
      t < Math.min(end, span.end.getTime());
      t += DAY_MS
    )
      inside.push(dayIso(new Date(t)));
    const due = inside.filter((d) => d < dueDay);
    const base = {
      key,
      label: labelOf(key, resolution, withYear),
      tick: labelOf(key, resolution),
      estimate: false,
      partial: false,
    } as const;
    if (due.length === 0) return { ...base, value: null, pending: true };
    const sum = sumOf(days, due);
    if (sum.complete === 0) return { ...base, value: null, pending: false };
    if (sum.listed === 0) return { ...base, value: null, pending: false, unlisted: true };
    const cut = resolution === "month" && (from < first.getTime() || end > span.end.getTime());
    return {
      ...base,
      value: sum.total,
      estimate: sum.sampled,
      partial: resolution === "month" && (sum.listed < due.length || cut),
      pending: false,
    };
  });
}

/** The source that ranks the Pages list for the range: the one the list would rank by. */
function rankingOf(window: readonly string[], edge: Days, browser: Days): 0 | 1 | null {
  const [edgeNow, browserNow] = [sumOf(edge, window).complete, sumOf(browser, window).complete];
  if (browserNow > 0 && browserNow >= edgeNow) return 1;
  if (edgeNow > 0) return 0;
  if (browserNow > 0) return 1;
  // Nothing in the days summed: whichever source holds more days around them.
  if (browser.size > 0 && browser.size >= edge.size) return 1;
  return edge.size > 0 ? 0 : null;
}

/** 1st, 2nd, 3rd, 4th, 11th, 21st: the rank of a page. */
export function ordinal(n: number): string {
  const tail = n % 100;
  if (tail >= 11 && tail <= 13) return `${n}th`;
  const suffix = ({ 1: "st", 2: "nd", 3: "rd" } as Record<number, string>)[n % 10] ?? "th";
  return `${n}${suffix}`;
}

/** The text a bar's reading gives: its page views with the marks of a figure, or why it has none. */
function readingOf(point: Point): string {
  if (point.pending) return NOT_YET;
  if (point.unlisted === true) return NOT_LISTED_READING;
  if (point.value === null) return NO_DATA;
  // The noun comes before the marks: "4,768 page views (incomplete)".
  return formatPointWith(point, formatNumber).replace(/^[^ ]+/, (number) => `${number} page views`);
}

/** The day, or month, a bar stands for, in the form of a reading. */
function dayOf(point: Point): string {
  return point.key.length === 10 ? formatWeekday(point.key) : point.label;
}

/**
 * R121, R122: one bar per day (per month for a long range) as SVG. The geometry is in percentages
 * and pixels, so the style sheet's 4 px gap and 4 px top corners hold at any width: each bar is
 * drawn a little larger than seen, with a stroke in the card's own colour that shows as the gap.
 * A day outside the day's top 200 is a full-height pale box with a one pixel border and no bottom
 * border. Every slot holds its reading as text.
 */
function renderBars(points: readonly Point[], path: string, last: number): SafeHtml {
  const n = Math.max(1, points.length);
  const largest = axisTop(Math.max(0, ...points.map((p) => p.value ?? 0)));
  const pitch = 100 / n;
  const slot = (p: Point, i: number): SafeHtml => {
    const x = `${Number((i * pitch).toFixed(4))}%`;
    const width = `${Number(pitch.toFixed(4))}%`;
    const current = i === last ? " on" : "";
    const shape =
      p.unlisted === true
        ? html`<rect class="pv-box" x="${x}" y="-2" width="${width}" height="${String(BARS_HEIGHT + 10)}" rx="6"/><rect class="pv-box-in" x="${x}" y="-2" width="${width}" height="${String(BARS_HEIGHT + 10)}" rx="7"/>`
        : p.value === null
          ? null
          : html`<rect class="pv-bar" x="${x}" y="${String(Number((BARS_HEIGHT - Math.max(1, (p.value / largest) * BARS_HEIGHT) - 2).toFixed(2)))}" width="${width}" height="${String(Number((Math.max(1, (p.value / largest) * BARS_HEIGHT) + 10).toFixed(2)))}" rx="6"/>`;
    return html`<g class="slot${current}" data-day="${dayOf(p)}" data-text="${readingOf(p)}">${shape}<rect class="hit" x="${x}" y="0" width="${width}" height="${String(BARS_HEIGHT)}"/></g>
`;
  };
  return html`<svg class="day-bars" role="img" aria-label="Page views per ${points.length > 0 && points[0]?.key.length === 7 ? "month" : "day"} for ${path}" width="100%" height="${String(BARS_HEIGHT)}">
${[25, 50, 75].map((at) => html`<line class="pv-grid" x1="0" x2="100%" y1="${String(at)}%" y2="${String(at)}%"/>`)}
${points.map(slot)}</svg>`;
}

/**
 * R68, R69, R121, R122: the path's page views, change, share of the site and daily bars. `path`
 * is the text of the address; it is written only through the escaping helper. `backHref` is the
 * Pages tab with the range kept.
 */
export function renderPathView(
  store: ReportingStore,
  site: string,
  path: string,
  range: ResolvedRange,
  now: Date,
  backHref: string,
): { readonly markup: SafeHtml; readonly estimate: boolean } {
  const window = dayWindow(range, now);
  const current = daysFrom(window.from, window.due);
  const earlier = range.previous === null ? null : dayIso(range.previous.start);
  const before = earlier === null ? [] : daysFrom(earlier, window.due);
  const afterRange = dayIso(
    new Date(Date.parse(`${dayIso(new Date(range.end.getTime() - 1))}T00:00:00Z`) + DAY_MS),
  );
  const [edge, browser] = SOURCES.map((s): Days => {
    const found = store.valueDays(site, s.name, path, earlier ?? window.from, afterRange);
    return new Map(found.map((d) => [d.day, d]));
  }) as [Days, Days];
  const stored = [edge, browser];
  const back = html`<a class="back" href="${backHref}">← All pages</a>`;
  const title = html`<h2 class="page-name">${path}</h2>`;
  // Nothing stored for the path in either range: the days exist, the path is in none of them.
  const listed = [edge, browser].some((days) => [...days.values()].some((d) => d.n !== null));
  const listing = readListing(store, site, window);
  const named = SOURCES.findIndex((s) => s.name === listing.source);
  const ranking = listed
    ? named >= 0
      ? (named as 0 | 1)
      : rankingOf(current, edge, browser)
    : null;
  const days = ranking === null ? undefined : stored[ranking];
  if (ranking === null || days === undefined) {
    return {
      markup: html`<section id="traffic">
${back}
${title}
<p>${edge.size + browser.size === 0 ? NO_PATH_DATA : NO_PATH_LISTED}</p>
</section>`,
      estimate: false,
    };
  }
  const sum = sumOf(days, current);
  // Day k of the range is paired with day k of the preceding one; only pairs of complete days count.
  const kept = current.flatMap((day, k) => (days.has(day) && days.has(before[k] ?? "") ? [k] : []));
  const paired =
    range.previous === null
      ? null
      : {
          now: sumOf(
            days,
            kept.map((k) => current[k] ?? ""),
          ),
          before: sumOf(
            days,
            kept.map((k) => before[k] ?? ""),
          ),
        };
  const pairsPartial = kept.length < window.due;
  const figure = figureOf(sum, sum.complete < window.due);
  // R122: a path not listed in the range has no change, no preceding figure and no rank to claim.
  const unlisted = sum.listed === 0;
  const change = unlisted
    ? null
    : paired === null
      ? renderChange("no preceding range")
      : changeOf(paired.now, paired.before, pairsPartial, figure.partial);
  const earlierFigure =
    unlisted || paired === null || paired.before.complete === 0
      ? null
      : figureOf(paired.before, pairsPartial);
  // The estimate mark is words; the incomplete mark is the icon, with its words hidden.
  const marks = (f: { readonly estimate: boolean; readonly partial: boolean }) =>
    html`${f.estimate ? html` <span class="marks">(${plain("estimate")})</span>` : null}${f.partial ? INCOMPLETE_MARK : null}`;
  // The rank among the pages of the list this figure belongs to, and the page's share of its total.
  const at = listing.rows.findIndex((r) => r.path === path);
  // R69: no complete day reads "no data", complete days without the path read "not listed".
  const share =
    sum.complete === 0
      ? NO_DATA
      : sum.listed === 0
        ? NOT_LISTED
        : listing.total === 0
          ? "n/a"
          : `${sum.sampled ? "~" : ""}${((sum.total / listing.total) * 100).toFixed(1)}%`;
  const pages = `${listing.rows.length} ${listing.rows.length === 1 ? "page" : "pages"}`;

  const resolution: "day" | "month" = range.resolution === "month" ? "month" : "day";
  const dueDay = dayIso(new Date(floorDay(now).getTime() - DAY_MS));
  const points = pathPoints(range, resolution, days, dueDay);
  // Without script the reading is the last day that has a figure.
  let last = -1;
  for (const [i, p] of points.entries()) if (p.value !== null) last = i;
  const shown = points[last];
  const middle = points.length > 2 ? points[Math.floor(points.length / 2)] : undefined;
  const end = points.length > 1 ? points[points.length - 1] : undefined;
  const tick = (p: Point | undefined): SafeHtml | null =>
    p === undefined ? null : p.key.length === 10 ? timeDayShort(p.key) : timeAs(p.key, p.label);
  const top = axisTop(Math.max(0, ...points.map((p) => p.value ?? 0)));
  const estimate = sum.sampled || points.some((p) => p.estimate);
  const markup = html`<section id="traffic">
${back}
<div class="path-head">
${title}
<div class="path-figures">
<div class="path-figure"><span class="meta">${plain("pageViews")}</span><span class="figure-line"><span class="big">${figure.number}</span>${marks(figure)}${change}</span>${earlierFigure === null ? null : html`<span class="meta small">vs <span class="num">${earlierFigure.number}</span>${marks(earlierFigure)}</span>`}</div>
<div class="path-figure"><span class="meta">Share of the site</span><span class="big">${share}</span>${at < 0 ? null : html`<span class="meta small">${ordinal(at + 1)} of ${pages}</span>`}</div>
</div>
</div>
<div class="card path-card" data-bars>
<p class="path-readout" aria-live="polite"><strong>${shown === undefined ? null : timeAs(shown.key, dayOf(shown))}</strong> <span>${shown === undefined ? NO_DATA : readingOf(shown)}</span></p>
<div class="path-plot">
<div class="y-axis"><span>${countAxis(top)}</span><span>${countAxis(top / 2)}</span><span>0</span></div>
<div class="day-plot">
${renderBars(points, path, last)}</div>
<ul class="visually-hidden">
${points.map(
  (p) => html`<li>${timeAs(p.key, dayOf(p))}: ${readingOf(p)}</li>
`,
)}</ul>
<div class="path-axis"><span>${tick(points[0])}</span><span>${tick(middle)}</span><span>${tick(end)}</span></div>
</div>
<p class="path-legend"><span class="key"><span class="swatch pv-bar"></span>Page views that day</span><span class="key"><span class="swatch pv-box"></span>Not listed: outside that day's top 200</span></p>
</div>
<p class="meta path-note">${PATH_NOTE}</p>
</section>`;
  return { markup, estimate };
}
