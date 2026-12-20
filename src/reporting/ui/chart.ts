// The one chart every range uses (R41): a bar per day, or per month on 12 months, under the
// range's total, its length tabs and its steps (R40, R40a). Drawn on the server as SVG whose
// geometry is in percent of the chart box, so no inline style is needed; the script only adds
// the reading of a bar (R58). Plain functions, no I/O.
import { RANGE_LENGTHS, type Range, type RangeLength } from "../dates";
import type { Bar, Series } from "../queries/series";
import { MAX_BACK } from "../routes";
import { chartScale, formatDay, formatNumber } from "./format";
import { type Html, html } from "./html";
import { icon } from "./icons";

/** A range to link to: its length and whole ranges back from today. */
export interface RangeLink {
  readonly length: RangeLength;
  readonly back: number;
}

/** One bar's place in the chart box, in percent of its width and height. */
export interface BarShape {
  readonly key: string;
  readonly x: number;
  readonly width: number;
  /** Percent of the box's height; null when the bar holds no counted day (drawn as nothing). */
  readonly height: number | null;
  /** The busiest bar, lit in brass (R58). */
  readonly busiest: boolean;
  /** The running day or month, hatched (R59). */
  readonly soFar: boolean;
}

/** The space between bars in percent of the box: a little wider between months. */
const GAP: Readonly<Record<RangeLength, number>> = { "7d": 0.7, "30d": 0.7, "12m": 1.6 };
/** How far a bar reaches under the box (in percent of its height), so only its top is rounded. */
export const OVERHANG = 2;

const round = (n: number) => Math.round(n * 1000) / 1000;

/**
 * Where each bar sits. One scale for every chart (`chartScale`): the busiest bar fills the box,
 * so the top of the box is the busiest figure and no bar reaches past it.
 */
export function chartShapes(
  bars: readonly Bar[],
  busiest: string | null,
  length: RangeLength,
): BarShape[] {
  const n = bars.length;
  const gap = n > 1 ? GAP[length] : 0;
  const width = n === 0 ? 0 : (100 - gap * (n - 1)) / n;
  const heights = chartScale(bars.map((b) => b.visits));
  return bars.map((bar, i) => ({
    key: bar.key,
    x: round(i * (width + gap)),
    width: round(width),
    height: heights[i] ?? null,
    busiest: bar.key === busiest,
    soFar: bar.soFar,
  }));
}

const MONTH = new Intl.DateTimeFormat("en-GB", { month: "short", timeZone: "UTC" });
const YEAR = new Intl.DateTimeFormat("en-GB", { year: "numeric", timeZone: "UTC" });
const WEEKDAY = new Intl.DateTimeFormat("en-GB", { weekday: "short", timeZone: "UTC" });

/** Noon UTC of a `YYYY-MM-DD` day or the first of a `YYYY-MM` month. */
const at = (key: string) => Date.parse(`${key.length === 7 ? `${key}-01` : key}T12:00:00Z`);

/** "8 Dec" (with the year when it is not today's). */
const dayName = (key: string, today: string) => formatDay(at(key), "UTC", at(today));

/** "Aug" (with the year when it is not today's). */
function monthName(key: string, today: string): string {
  const year = YEAR.format(at(key));
  return year === YEAR.format(at(today))
    ? MONTH.format(at(key))
    : `${MONTH.format(at(key))} ${year}`;
}

/** The range above the total: "19 Nov – 18 Dec"; on 12 months "Jan – Dec 2026". */
export function rangeLabel(range: Range, today: string): string {
  if (range.length !== "12m") return `${dayName(range.from, today)} – ${dayName(range.to, today)}`;
  const first = range.from.slice(0, 7);
  const last = range.to.slice(0, 7);
  const sameYear = first.slice(0, 4) === last.slice(0, 4);
  const from = sameYear
    ? MONTH.format(at(first))
    : `${MONTH.format(at(first))} ${first.slice(0, 4)}`;
  return `${from} – ${MONTH.format(at(last))} ${last.slice(0, 4)}`;
}

/** A bar's name in its reading: "Mon 8 Dec", or "Dec 2026" on 12 months. */
export function barName(bar: Bar, length: RangeLength): string {
  if (length === "12m") return `${MONTH.format(at(bar.key))} ${bar.key.slice(0, 4)}`;
  return `${WEEKDAY.format(at(bar.key))} ${formatDay(at(bar.key), "UTC", at(bar.key))}`;
}

const plural = (n: number, word: string) => `${formatNumber(n)} ${word}${n === 1 ? "" : "s"}`;

/** What a bar reads when touched, hovered or keyed: the bold part and the rest (R58, R59). */
export function barReading(
  bar: Bar,
  length: RangeLength,
  pageViews: boolean,
): { readonly bold: string; readonly rest: string } {
  const name = barName(bar, length);
  if (bar.visits === null) return { bold: `${name} · not counted`, rest: "" };
  const views = pageViews ? ` · ${plural(bar.pageViews ?? 0, "page view")}` : "";
  return {
    bold: `${name} · ${plural(bar.visits, "visit")}`,
    rest: `${bar.soFar ? " so far" : ""}${views}`,
  };
}

/** What the chart reads by default: the busiest day or month, and what the hatch is (R58, R59). */
export function defaultReading(series: Series, length: RangeLength, today: string): Html {
  const best = series.bars.find((b) => b.key === series.busiest);
  if (best === undefined || best.visits === null) return html``;
  const unit = length === "12m" ? "month" : "day";
  const name = length === "12m" ? monthName(best.key, today) : dayName(best.key, today);
  const running = series.bars.find((b) => b.soFar);
  const hatch =
    running === undefined
      ? ""
      : length === "12m"
        ? ` · ${MONTH.format(at(running.key))} so far is hatched`
        : " · today so far is hatched";
  return html`Busiest ${unit} <b>${name} · ${plural(best.visits, "visit")}</b>${hatch}`;
}

const pct = (n: number) => `${round(n)}%`;

function barMarks(id: string, shape: BarShape): Html {
  if (shape.height === null) return html``;
  const x = pct(shape.x);
  const width = pct(shape.width);
  const fill = shape.soFar
    ? html` fill="url(#${id}-${shape.busiest ? "hatch-lit" : "hatch"})"`
    : html``;
  const top = html`<rect x="${x}" y="${pct(100 - shape.height)}" width="${width}" height="${pct(shape.height + OVERHANG)}"${fill}/>`;
  // The baseline keeps a bar of 0, or one too small to see, a visible line (never nothing).
  const base = html`<line x1="${x}" x2="${pct(shape.x + shape.width)}" y1="100%" y2="100%"/>`;
  return html`${shape.height > 0 ? top : ""}${base}`;
}

function hatch(id: string, name: string): Html {
  return html`<pattern id="${id}-${name}" class="${name}" width="4" height="4" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="2" height="4"/></pattern>`;
}

export interface ChartOptions {
  /** Unique on the page: names the readout and the hatch patterns. */
  readonly id: string;
  readonly range: Range;
  readonly today: string;
  readonly series: Series;
  /** Each bar's reading also names its page views (a page's screen, F3). */
  readonly pageViews?: boolean;
}

/** The bars and the readout under them. */
export function chart(options: ChartOptions): Html {
  const { id, range, today, series } = options;
  const unit = range.length === "12m" ? "month" : "day";
  const shapes = chartShapes(series.bars, series.busiest, range.length);
  const groups = shapes.map((shape, i) => {
    const bar = series.bars[i] as Bar;
    const reading = barReading(bar, range.length, options.pageViews === true);
    const cls = [
      "b",
      shape.busiest ? "lit" : "",
      shape.soFar ? "run" : "",
      shape.height === null ? "none" : "",
    ]
      .filter((c) => c !== "")
      .join(" ");
    return html`<g class="${cls}" data-b="${reading.bold}" data-t="${reading.rest}">${barMarks(id, shape)}</g>`;
  });
  const label = `Visits per ${unit}, ${rangeLabel(range, today)}. Arrow keys read each ${unit}.`;
  return html`<div class="chart${range.length === "12m" ? " months" : ""}" data-chart tabindex="0" role="group" aria-label="${label}" aria-describedby="${id}-read"><svg aria-hidden="true" focusable="false"><defs>${hatch(id, "hatch")}${hatch(id, "hatch-lit")}</defs>${groups}</svg></div><p class="readout" id="${id}-read" aria-live="polite">${defaultReading(series, range.length, today)}</p>`;
}

const LENGTH_NAMES: Readonly<Record<RangeLength, string>> = {
  "7d": "7 days",
  "30d": "30 days",
  "12m": "12 months",
};

/** The length tabs, and "Back to today" at their end when the range does not end today (R40a). */
export function lengthTabs(range: Range, href: (link: RangeLink) => string): Html {
  const tabs = RANGE_LENGTHS.map(
    (length) =>
      html`<a href="${href({ length, back: 0 })}"${length === range.length ? html` aria-current="true"` : ""}>${LENGTH_NAMES[length]}</a>`,
  );
  const now = range.endsToday
    ? ""
    : html`<a class="now" href="${href({ length: range.length, back: 0 })}">Back to today</a>`;
  return html`<nav class="tabs" aria-label="Range length">${tabs}${now}</nav>`;
}

function step(
  direction: "left" | "right",
  target: number | null,
  range: Range,
  href: (link: RangeLink) => string,
): Html {
  const label = direction === "left" ? "Earlier range" : "Later range";
  if (target === null) {
    return html`<button type="button" class="step" disabled aria-label="${label}">${icon(direction)}</button>`;
  }
  return html`<a class="step" href="${href({ length: range.length, back: target })}" aria-label="${label}">${icon(direction)}</a>`;
}

export interface HeroOptions extends ChartOptions {
  /** The link to another range of the same screen. */
  readonly href: (link: RangeLink) => string;
  /** Lines under the total (the change, the last hit, page views); the screen writes them. */
  readonly lines?: Html;
}

/**
 * The top of Home, a site and a page (F1, F3): length tabs, the total between its steps, the
 * screen's lines, then the chart and its readout. A range with no counted day shows no total.
 */
export function hero(options: HeroOptions): Html {
  const { range, today, series, href } = options;
  const earlier = range.back >= MAX_BACK ? null : range.back + 1;
  const later = range.endsToday ? null : range.back - 1;
  const total =
    series.visits === null
      ? html`<div class="big" aria-label="Not counted">–</div>`
      : html`<div class="big">${formatNumber(series.visits)}</div>`;
  return html`<section class="hero" aria-label="Visits">${lengthTabs(range, href)}<div class="mid">${step("left", earlier, range, href)}<div class="total"><div class="lab">${rangeLabel(range, today)}</div>${total}</div>${step("right", later, range, href)}</div><div class="lines">${options.lines ?? ""}</div>${chart(options)}</section>`;
}

/** Heights of the waiting bars: a fixed, uneven skyline (S2). */
const waiting = (i: number) => 22 + 10 * Math.abs(Math.sin(i * 1.7));

/** The hero while its figures are on their way (S2): the tabs stay, the rest waits. */
export function heroLoading(range: Range, href: (link: RangeLink) => string): Html {
  const n = range.buckets.length;
  const gap = GAP[range.length];
  const width = (100 - gap * (n - 1)) / n;
  const bars = range.buckets.map((_, i) => {
    const h = waiting(i);
    return html`<rect x="${pct(i * (width + gap))}" y="${pct(100 - h)}" width="${pct(width)}" height="${pct(h + OVERHANG)}"/>`;
  });
  const off = (d: "left" | "right") => step(d, null, range, href);
  return html`<section class="hero" aria-label="Visits" aria-busy="true">${lengthTabs(range, href)}<div class="mid">${off("left")}<div class="total" aria-hidden="true"><span class="sk lab-sk"></span><span class="sk big-sk"></span></div>${off("right")}</div><div class="lines"><span class="sk line-sk"></span></div><div class="chart waiting" aria-hidden="true"><svg focusable="false">${bars}</svg></div><p class="readout"><span class="sk read-sk"></span></p><span class="sr" role="status">Loading visits</span></section>`;
}

/** The gap between a row plot's bars, in percent of its width. */
const PLOT_GAP = 0.45;
/** The least height of a row plot's bar, in percent, so a quiet day still shows. */
const PLOT_FLOOR = 4;

/**
 * The small plot of a list row (F2): one bar per day or month of the series on the chart's one
 * scale, the busiest darker, the running one lighter. Days not counted draw nothing. Wide only.
 */
export function rowPlot(series: Series): Html {
  const n = series.bars.length;
  const width = n === 0 ? 0 : (100 - PLOT_GAP * (n - 1)) / n;
  const heights = chartScale(series.bars.map((b) => b.visits));
  const bars = series.bars.map((bar, i) => {
    const h = heights[i];
    if (h === null || h === undefined) return "";
    const height = Math.max(h, PLOT_FLOOR);
    const cls = bar.key === series.busiest ? "pb pk" : bar.soFar ? "pb run" : "pb";
    return html`<rect class="${cls}" x="${pct(i * (width + PLOT_GAP))}" y="${pct(100 - height)}" width="${pct(width)}" height="${pct(height)}"/>`;
  });
  return html`<svg class="rplot" aria-hidden="true" focusable="false">${bars}</svg>`;
}
