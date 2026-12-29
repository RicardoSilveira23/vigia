// The one graph every range uses (R525): a column per day, or per month on 12 months. Drawn on the
// server. A column and each line is an SVG of its own whose height is an attribute in percent of the plot, so that no style
// attribute is needed (R573) and a column's corners and the gap beside it stay as they are at every
// width. The script adds the reading of a day (R528). Plain functions, no I/O.

import type { Mark } from "../../store";
import { type Range, type RangeLength, rangeBefore } from "../dates";
import type { Usual } from "../queries/read-usual";
import type { Bar, BarVisits, Series } from "../queries/series";
import { chartScale, formatDay, formatNumber, MONTHS, rowFigure } from "./format";
import { type Html, html } from "./html";

/** One bar's place in a row's small plot, in percent of its width and height. */
export interface BarShape {
  readonly key: string;
  readonly x: number;
  readonly width: number;
  /** Percent of the box's height; null when the bar holds no counted day (drawn as nothing). */
  readonly height: number | null;
  /** The busiest bar, drawn darker. */
  readonly busiest: boolean;
  /** The running day or month, drawn fainter. */
  readonly soFar: boolean;
}

/** The space between bars in percent of the box: a little wider between months. */
const GAP: Readonly<Record<RangeLength, number>> = { "7d": 0.7, "30d": 0.7, "12m": 1.6 };

const round = (n: number) => Math.round(n * 1000) / 1000;

/** Where each bar of a row's small plot sits: the busiest one fills the box (`chartScale`). */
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

const WEEKDAY = new Intl.DateTimeFormat("en-GB", { weekday: "short", timeZone: "UTC" });

/** Noon UTC of a `YYYY-MM-DD` day or the first of a `YYYY-MM` month. */
const at = (key: string) => Date.parse(`${key.length === 7 ? `${key}-01` : key}T12:00:00Z`);

/** "8 Dec" (with the year when it is not today's). */
export const dayName = (key: string, today: string) => formatDay(at(key), "UTC", at(today));

/** The month of a day or month key, in three letters. */
const month = (key: string) => MONTHS[Number(key.slice(5, 7)) - 1] ?? "";

/** "Aug" (with the year when it is not today's). */
function monthName(key: string, today: string): string {
  const year = key.slice(0, 4);
  return year === today.slice(0, 4) ? month(key) : `${month(key)} ${year}`;
}

/** The days of a range: "19 Nov – 18 Dec", "12 – 18 Dec" in one month; on 12 months "Jan – Dec 2026". */
export function rangeLabel(range: Range, today: string): string {
  if (range.length !== "12m") {
    const { from, to } = range;
    const first =
      from.slice(0, 7) === to.slice(0, 7) ? String(Number(from.slice(8))) : dayName(from, today);
    return `${first} – ${dayName(to, today)}`;
  }
  const first = range.from.slice(0, 7);
  const last = range.to.slice(0, 7);
  const sameYear = first.slice(0, 4) === last.slice(0, 4);
  const from = sameYear ? month(first) : `${month(first)} ${first.slice(0, 4)}`;
  return `${from} – ${month(last)} ${last.slice(0, 4)}`;
}

/** A day or month by its full name: "Mon 7 Dec", "Nov" (with the year when it is not today's). */
function fullName(key: string, today: string): string {
  if (key.length === 7) return monthName(key, today);
  return `${WEEKDAY.format(at(key))} ${dayName(key, today)}`;
}

const plural = (n: number, word: string) => `${formatNumber(n)} ${word}${n === 1 ? "" : "s"}`;

/** How high a column stands and where the line of the earlier day is, in percent of the plot. */
export interface ColumnHeights {
  /** Null for a bar that was not counted. */
  readonly column: number | null;
  /** The column and the line while the earlier days are shown; null without earlier days. */
  readonly beside: { readonly column: number | null; readonly line: number } | null;
}

/**
 * The heights of a graph. The highest column reaches the top of the plot; while the earlier days are
 * shown they count for the scale too (R526), so the highest of both does.
 */
export function columnHeights(
  visits: BarVisits,
  earlier: readonly number[] | null,
): ColumnHeights[] {
  const alone = chartScale(visits);
  const both = earlier === null ? null : chartScale([...visits, ...earlier]);
  return alone.map((column, i) => ({
    column,
    beside: both === null ? null : { column: both[i] ?? null, line: both[visits.length + i] ?? 0 },
  }));
}

/** A line behind the columns: the visits it stands for and its height, in percent of the plot. */
export interface ScaleLine {
  readonly words: string;
  readonly height: number;
}

/**
 * The lines behind a graph whose highest column is `most` visits: the largest round step (1, 2 or 5
 * and zeros) that gives two lines at least, so there are never more than four. One line for one
 * visit, none without a visit.
 */
export function scaleLines(most: number): ScaleLine[] {
  if (most < 1) return [];
  const ten = 10 ** Math.floor(Math.log10(most));
  const step = Math.max(1, [5, 2, 1, 0.5].map((n) => n * ten).find((n) => most >= n * 2) ?? 1);
  return Array.from({ length: Math.floor(most / step) }, (_, i) => {
    const value = step * (i + 1);
    // A round value has no need of the zeros a shortened figure ends with: "1M", not "1.00M".
    const words = rowFigure(value)
      .replace(/(\.\d*?)0+M$/, "$1M")
      .replace(".M", "M");
    return { words, height: round((value / most) * 100) };
  });
}

/** The words of a usual that is not a whole number of visits: "50", "under 1". */
function usualWords(usual: number, soFar: boolean): string {
  const figure = usual > 0 && usual < 0.5 ? "under 1" : formatNumber(Math.round(usual));
  return `usual ${soFar ? "by now " : ""}${figure}`;
}

/** What is said of a bar, part by part; the script joins them with commas (R528). */
export interface BarReading {
  /** "Mon 7 Dec", "Nov", "Today so far". */
  readonly name: string;
  /** "42 visits, usual 50", "not counted" (R525). */
  readonly says: string;
  /** "Sat 7 Nov: 26", said while the earlier days are shown. */
  readonly earlier: string | null;
  /** Every note of the bar's days (R527), the earliest first. */
  readonly notes: readonly string[];
}

/** The notes on the days of a bar, the earliest first. */
const notesOf = (bar: Bar, marks: readonly Mark[]) =>
  marks
    .filter((mark) => mark.day >= bar.from && mark.day <= bar.to)
    .sort((a, b) => (a.day < b.day ? -1 : 1))
    .map((mark) => mark.text);

/** The readings of a graph, a bar each. */
export function barReadings({
  range,
  today,
  series,
  usual,
  marks,
  before,
}: GraphOptions): BarReading[] {
  const earlier = before === true ? series.earlier : null;
  const buckets = earlier === null ? [] : rangeBefore(range, today).buckets;
  return series.bars.map((bar, i) => {
    const name = bar.soFar
      ? `${range.length === "12m" ? "This month" : "Today"} so far`
      : fullName(bar.key, today);
    const said = usual?.bars[i] ?? null;
    const says = bar.visits === null ? ["not counted"] : [plural(bar.visits, "visit")];
    // Every day a site is counted on is one, but its first month may lack days (I5).
    const { since } = series;
    if (range.length === "12m" && since !== null && since > bar.from && since <= bar.to)
      says.push("counted in part");
    if (bar.visits !== null && said !== null) says.push(usualWords(said, bar.soFar));
    const then = buckets[i];
    return {
      name,
      says: says.join(", "),
      earlier:
        earlier === null || then === undefined
          ? null
          : `${fullName(then.key, today)}: ${formatNumber(earlier[i] ?? 0)}`,
      notes: notesOf(bar, marks ?? []),
    };
  });
}

/** The words under the columns: on 30 days three dates and the end, on 12 months every third one. */
function axisWords({ length, endsToday }: Range, bars: readonly Bar[]): (string | null)[] {
  const last = bars.length - 1;
  return bars.map(({ key }, i) => {
    if (length === "12m") return i % 3 === 0 || i === last ? month(key) : null;
    if (i === last && endsToday) return length === "7d" ? "Today" : "Today so far";
    if (length === "7d") return WEEKDAY.format(at(key));
    // The range over the graph names the year.
    return i === last || (i % 9 === 0 && i < 20) ? formatDay(at(key), "UTC", at(key)) : null;
  });
}

export interface GraphOptions {
  readonly range: Range;
  readonly today: string;
  readonly series: Series;
  /** What is usual for each bar (R533). */
  readonly usual?: Usual;
  /** The notes of the graph's site (R527); none on Overview. */
  readonly marks?: readonly Mark[];
  /** The days of the range before can be shown (R526): not over all sites, not on Pages. */
  readonly before?: boolean;
  /** The colour of a site instead of brass (R519): which of the site colours, from 0. */
  readonly colour?: number;
  /** Lines behind the columns that say how many visits their heights are; shown when wide. */
  readonly scale?: boolean;
}

/** The lines of the scale, each with its visits over its end. A height is an attribute (R573). */
function scale(bars: readonly Bar[]): Html {
  const lines = scaleLines(Math.max(0, ...bars.map((bar) => bar.visits ?? 0)));
  const drawn = lines.map(({ words, height }) => {
    const y = `${round(100 - height)}%`;
    return html`<line x2="100%" y1="${y}" y2="${y}"/><text x="100%" y="${y}">${words}</text>`;
  });
  return html`<svg class="scale" aria-hidden="true" focusable="false">${drawn}</svg>`;
}

/** A height as an attribute, and the one it has while the earlier days are shown, if there are any. */
const height = (alone: number, beside: number | undefined) =>
  html` height="${round(alone)}%"${beside === undefined ? "" : html` data-beside="${round(beside)}%"`}`;

/** One column: its bar, the line of the earlier day, its note and the word under it. */
function column(bar: Bar, heights: ColumnHeights, reading: BarReading, word: string | null): Html {
  const { visits } = bar;
  const { beside } = heights;
  const own = heights.column ?? 0;
  const shown = beside === null ? undefined : (beside.column ?? 0);
  const cls = [
    "col",
    visits === null ? "none" : visits === 0 ? "zero" : "",
    bar.soFar ? "now" : "",
  ].filter((c) => c !== "");
  const line = beside === null ? "" : html`<svg class="was"${height(beside.line, undefined)}/>`;
  // The newest of a month's notes is the one with words; its reading names them all.
  const text = reading.notes.at(-1);
  const note =
    text === undefined
      ? ""
      : html`<svg class="note"${height(100 - own, shown === undefined ? undefined : 100 - shown)}/><bdi>${text}</bdi>`;
  const said = html` data-name="${reading.name}" data-says="${reading.says}"${reading.earlier === null ? "" : html` data-earlier="${reading.earlier}"`}${text === undefined ? "" : html` data-notes="${reading.notes.join(", ")}"`}`;
  return html`<div class="${cls.join(" ")}" data-day="${bar.key}"${said}><svg class="bar"${height(own, shown)}/>${line}${note}${word === null ? "" : html`<small>${word}</small>`}</div>`;
}

/**
 * The graph. Without script it is a picture with a name; the script makes it the one control that
 * reads a day, for keys and screen readers too (R528). It fills the height it is given.
 */
export function graph(options: GraphOptions): Html {
  const { range, series } = options;
  const { bars } = series;
  const earlier = options.before === true ? series.earlier : null;
  const readings = barReadings(options);
  const heights = columnHeights(
    bars.map((bar) => bar.visits),
    earlier,
  );
  const words = axisWords(range, bars);
  const columns = bars.map((bar, i) =>
    column(bar, heights[i] as ColumnHeights, readings[i] as BarReading, words[i] ?? null),
  );
  const cls = [
    "graph",
    `in-${range.length}`,
    readings.some((reading) => reading.notes.length > 0) ? "noted" : "",
    options.colour === undefined ? "" : `own site-${options.colour + 1}`,
  ].filter((c) => c !== "");
  const unit = range.length === "12m" ? "month" : "day";
  const total = series.visits === null ? "not counted" : `${plural(series.visits, "visit")} in all`;
  return html`<div class="${cls.join(" ")}" data-graph><div class="plot" role="img" aria-label="Visits by ${unit}, ${total}" data-keys="Visits by ${unit}. Arrow keys read one." data-total="${total}">${options.scale === true ? scale(bars) : ""}<div class="cols" aria-hidden="true">${columns}</div><div class="tag" aria-hidden="true"><svg width="0"/><span></span></div></div></div>`;
}
