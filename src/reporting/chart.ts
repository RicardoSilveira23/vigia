// Plain functions: no I/O. One server-side SVG bar chart per series, and the same figures as a table (R43).
import { html, type SafeHtml } from "./escape";
import { formatNumber, formatPoint, NO_DATA, NOT_YET, type Point } from "./series";
import { renderStateMark, stateOfClass } from "./state-mark";

const WIDTH = 640;
const HEIGHT = 220;
const LEFT = 56;
const RIGHT = 8;
const TOP = 8;
const BOTTOM = 28;
const PLOT_W = WIDTH - LEFT - RIGHT;
const PLOT_H = HEIGHT - TOP - BOTTOM;
const BASE = TOP + PLOT_H;

function n(value: number): number {
  return Number(value.toFixed(2));
}

/** Faint horizontal lines at each quarter of the plot: the same for every chart. */
const GRID = html`<g class="grid">
${[0.25, 0.5, 0.75, 1].map((f) => html`<line x1="${LEFT}" y1="${n(BASE - f * PLOT_H)}" x2="${WIDTH - RIGHT}" y2="${n(BASE - f * PLOT_H)}" />\n`)}</g>`;

/** One entry of a legend: `cls` picks the colour and shape of its dot. */
export interface LegendItem {
  readonly cls: string;
  readonly label: string | SafeHtml;
}

/** The marks a series uses besides its bars, for the legend: only those its points really have. */
export function stateItems(points: readonly Point[]): LegendItem[] {
  const items: LegendItem[] = [];
  if (points.some((p) => !p.pending && p.value !== null && p.estimate))
    items.push({ cls: "k-estimate", label: "estimate" });
  if (points.some((p) => !p.pending && p.value !== null && p.partial))
    items.push({ cls: "k-partial", label: "partial" });
  if (points.some((p) => !p.pending && p.value === null))
    items.push({ cls: "k-gap", label: NO_DATA });
  if (points.some((p) => p.pending)) items.push({ cls: "k-pending", label: NOT_YET });
  return items;
}

/** The legend above a plot: a dot and a label per entry; a status class that is a state gets its shape (R74). */
export function renderLegend(items: readonly LegendItem[]): SafeHtml {
  return html`<ul class="legend">
${items.map((item) => {
  const state = stateOfClass(item.cls);
  return state === undefined
    ? html`<li><span class="dot ${item.cls}"></span>${item.label}</li>\n`
    : html`<li>${renderStateMark(state, item.label)}</li>\n`;
})}</ul>`;
}

/** How a point is written as text; the default writes a count. */
type Format = (point: Point) => string;

function bar(
  point: Point,
  x: number,
  width: number,
  max: number,
  format: Format = formatPoint,
): SafeHtml {
  const label = `${point.label}: ${format(point)}`;
  if (point.pending) {
    return html`<rect class="pending" fill="none" x="${x}" y="${TOP}" width="${width}" height="${PLOT_H}" data-label="${label}"><title>${NOT_YET}</title></rect>`;
  }
  if (point.value === null) {
    // A gap is its own mark, as tall as the chart, so that it cannot be taken for a zero.
    return html`<rect class="gap" fill="none" x="${x}" y="${TOP}" width="${width}" height="${PLOT_H}" data-label="${label}"><title>${NO_DATA}</title></rect>`;
  }
  const height = max === 0 ? 0 : n((point.value / max) * PLOT_H);
  const kind =
    point.value === 0
      ? "bar zero"
      : `bar${point.estimate ? " estimate" : ""}${point.partial ? " partial" : ""}`;
  return html`<rect class="${kind}" x="${x}" y="${n(BASE - height)}" width="${width}" height="${height}" data-label="${label}" />`;
}

/** A reference value drawn as a horizontal line across a chart. */
export interface Threshold {
  readonly value: number;
  readonly label: string;
}

/**
 * One `<svg>`: no style attribute, no script, nothing from another host. `format` and `axis` write
 * a point and the top of the axis when the figure is not a count; `threshold` draws a line, and the
 * axis reaches 15% above it so that its label stays inside the chart.
 */
export function renderChart(input: {
  readonly title: string;
  readonly description: string;
  readonly points: readonly Point[];
  readonly format?: Format;
  readonly axis?: (value: number) => string;
  readonly threshold?: Threshold;
  /** A fixed top of the axis, for a figure with a natural ceiling such as a percentage. */
  readonly axisMax?: number;
}): SafeHtml {
  const { points } = input;
  const largest = Math.max(0, ...points.map((p) => p.value ?? 0));
  // Headroom above the threshold keeps its line and label inside the chart when no bar reaches it.
  const max =
    input.axisMax ??
    (input.threshold === undefined ? largest : Math.max(input.threshold.value * 1.15, largest));
  const lineY =
    input.threshold === undefined || max === 0
      ? null
      : n(BASE - (input.threshold.value / max) * PLOT_H);
  const line =
    input.threshold === undefined || lineY === null
      ? null
      : html`<line class="threshold" x1="${LEFT}" y1="${lineY}" x2="${WIDTH - RIGHT}" y2="${lineY}" stroke="currentColor" />
<text class="threshold-label" x="${WIDTH - RIGHT}" y="${n(Math.max(lineY - 3, TOP + 10))}" text-anchor="end">${input.threshold.label}</text>
`;
  const step = PLOT_W / Math.max(points.length, 1);
  const width = n(Math.max(step * 0.8, 0.5));
  const bars = points.map((point, i) =>
    bar(point, n(LEFT + i * step + (step - width) / 2), width, max, input.format),
  );
  const xLabel = (point: Point | undefined, x: number, anchor: string) =>
    point === undefined
      ? null
      : html`<text x="${x}" y="${HEIGHT - 8}" text-anchor="${anchor}">${point.label}</text>\n`;
  return html`<svg role="img" viewBox="0 0 ${WIDTH} ${HEIGHT}" width="${WIDTH}" height="${HEIGHT}">
<title>${input.title}</title>
<desc>${input.description}</desc>
${GRID}
<g class="axis">
<line x1="${LEFT}" y1="${BASE}" x2="${WIDTH - RIGHT}" y2="${BASE}" />
<text x="${LEFT - 4}" y="${BASE}" text-anchor="end">0</text>
<text x="${LEFT - 4}" y="${TOP + 8}" text-anchor="end">${(input.axis ?? formatNumber)(max)}</text>
${xLabel(points[0], LEFT, "start")}${points.length > 2 ? xLabel(points[Math.floor(points.length / 2)], LEFT + PLOT_W / 2, "middle") : null}${points.length > 1 ? xLabel(points[points.length - 1], WIDTH - RIGHT, "end") : null}</g>
${bars.map((b) => html`${b}\n`)}${line}</svg>`;
}

/** The figures of a chart as text: one row per point, a gap reading "no data". */
export function renderTable(input: {
  readonly caption: string;
  readonly period: string;
  readonly measure: string;
  readonly points: readonly Point[];
  readonly format?: Format;
}): SafeHtml {
  const format = input.format ?? formatPoint;
  return html`<div class="scroll">
<table>
<caption>${input.caption}</caption>
<thead><tr><th scope="col">${input.period}</th><th scope="col">${input.measure}</th></tr></thead>
<tbody>
${input.points.map((p) => html`<tr><th scope="row">${p.label}</th><td>${format(p)}</td></tr>\n`)}</tbody>
</table>
</div>`;
}

/** The status classes, bottom of a stack first; "other" holds what no class covers. */
export const STATUS_CLASSES = ["2xx", "3xx", "4xx", "5xx", "other"] as const;
export type StatusClass = (typeof STATUS_CLASSES)[number];

/** One series per status class over the same buckets (R35). */
export type ClassPoints = Readonly<Record<StatusClass, readonly Point[]>>;

/** One named series of a stacked chart: `cls` is the CSS class of its segments. */
export interface NamedSeries {
  readonly name: string;
  /** The name is the app's own label, not a stored value: drawn in emphasis so that the two differ. */
  readonly own?: boolean;
  readonly cls: string;
  readonly points: readonly Point[];
}

/** One `<svg>` of stacked bars over the same buckets, one segment per series; gaps and pending buckets as in `renderChart`. */
export function renderSeriesChart(input: {
  readonly title: string;
  readonly description: string;
  readonly series: readonly NamedSeries[];
}): SafeHtml {
  const first = input.series[0]?.points ?? [];
  const sums = first.map((_, i) =>
    input.series.reduce((sum, s) => sum + (s.points[i]?.value ?? 0), 0),
  );
  const max = Math.max(0, ...sums);
  const step = PLOT_W / Math.max(first.length, 1);
  const width = n(Math.max(step * 0.8, 0.5));
  const bars = first.map((head, i) => {
    const x = n(LEFT + i * step + (step - width) / 2);
    if (head.pending || head.value === null) return bar(head, x, width, max);
    let top = BASE;
    return input.series.map((s) => {
      const point = s.points[i] ?? head;
      const height = max === 0 ? 0 : n(((point.value ?? 0) / max) * PLOT_H);
      top = n(top - height);
      const kind = `bar seg ${s.cls}${point.estimate ? " estimate" : ""}${point.partial ? " partial" : ""}`;
      return html`<rect class="${kind}" x="${x}" y="${top}" width="${width}" height="${height}" data-label="${`${point.label} ${s.name}: ${formatPoint(point)}`}" />\n`;
    });
  });
  const xLabel = (point: Point | undefined, x: number, anchor: string) =>
    point === undefined
      ? null
      : html`<text x="${x}" y="${HEIGHT - 8}" text-anchor="${anchor}">${point.label}</text>\n`;
  return html`<svg role="img" viewBox="0 0 ${WIDTH} ${HEIGHT}" width="${WIDTH}" height="${HEIGHT}">
<title>${input.title}</title>
<desc>${input.description}</desc>
${GRID}
<g class="axis">
<line x1="${LEFT}" y1="${BASE}" x2="${WIDTH - RIGHT}" y2="${BASE}" />
<text x="${LEFT - 4}" y="${BASE}" text-anchor="end">0</text>
<text x="${LEFT - 4}" y="${TOP + 8}" text-anchor="end">${formatNumber(max)}</text>
${xLabel(first[0], LEFT, "start")}${first.length > 2 ? xLabel(first[Math.floor(first.length / 2)], LEFT + PLOT_W / 2, "middle") : null}${first.length > 1 ? xLabel(first[first.length - 1], WIDTH - RIGHT, "end") : null}</g>
${bars.map((b) => html`${b}\n`)}</svg>`;
}

/** A series name as text, or as an emphasised app label when it is not a stored value. */
export function ownLabel(s: { readonly name: string; readonly own?: boolean }): SafeHtml {
  return s.own ? html`<em class="own">${s.name}</em>` : html`${s.name}`;
}

/** The figures of a stacked chart as text: one row per bucket, one column per series. */
export function renderSeriesTable(input: {
  readonly caption: string;
  readonly period: string;
  readonly series: readonly {
    readonly name: string;
    readonly own?: boolean;
    readonly points: readonly Point[];
  }[];
}): SafeHtml {
  const first = input.series[0]?.points ?? [];
  return html`<div class="scroll">
<table>
<caption>${input.caption}</caption>
<thead><tr><th scope="col">${input.period}</th>${input.series.map((s) => html`<th scope="col">${ownLabel(s)}</th>`)}</tr></thead>
<tbody>
${first.map((p, i) => html`<tr><th scope="row">${p.label}</th>${input.series.map((s) => html`<td>${s.points[i] === undefined ? NO_DATA : formatPoint(s.points[i])}</td>`)}</tr>\n`)}</tbody>
</table>
</div>`;
}

const statusSeries = (points: ClassPoints): NamedSeries[] =>
  STATUS_CLASSES.map((c) => ({ name: c, cls: `c${c}`, points: points[c] }));

/** One `<svg>` of stacked bars, one segment per status class; gaps and pending buckets as in `renderChart`. */
export function renderStackedChart(input: {
  readonly title: string;
  readonly description: string;
  readonly points: ClassPoints;
}): SafeHtml {
  return renderSeriesChart({
    title: input.title,
    description: input.description,
    series: statusSeries(input.points),
  });
}

/** The figures of the stacked chart as text: one row per bucket, one column per class. */
export function renderClassTable(input: {
  readonly caption: string;
  readonly period: string;
  readonly points: ClassPoints;
}): SafeHtml {
  return renderSeriesTable({
    caption: input.caption,
    period: input.period,
    series: statusSeries(input.points),
  });
}

const SPARK_W = 160;
const SPARK_H = 40;
const SPARK_PAD = 2;

/** A line through the values, broken at every gap; a lone value is a dot. */
function sparkPath(values: readonly (number | null)[], max: number, count: number): string {
  const x = (i: number) =>
    n(count < 2 ? SPARK_W / 2 : SPARK_PAD + (i / (count - 1)) * (SPARK_W - 2 * SPARK_PAD));
  const y = (v: number) =>
    n(
      max === 0 ? SPARK_H - SPARK_PAD : SPARK_H - SPARK_PAD - (v / max) * (SPARK_H - 2 * SPARK_PAD),
    );
  const parts: string[] = [];
  for (let i = 0; i < values.length; i++) {
    const v = values[i];
    if (v === null || v === undefined) continue;
    const joined = i > 0 && values[i - 1] != null;
    const alone = !joined && (i + 1 >= values.length || values[i + 1] == null);
    parts.push(`${joined ? "L" : "M"}${x(i)} ${y(v)}${alone ? "h.01" : ""}`);
  }
  return parts.join(" ");
}

/**
 * R29: a series of the range as a solid line over the preceding range as a dashed one, on one
 * scale and without an axis. A missing bucket breaks a line; the figures are the site page's.
 */
export function renderSparkline(input: {
  readonly title: string;
  readonly current: readonly Point[];
  readonly previous: readonly Point[];
}): SafeHtml {
  const now = input.current.map((p) => p.value);
  const then = input.previous.map((p) => p.value);
  const max = Math.max(0, ...now.map((v) => v ?? 0), ...then.map((v) => v ?? 0));
  const count = Math.max(now.length, then.length);
  return html`<svg class="spark" role="img" viewBox="0 0 ${SPARK_W} ${SPARK_H}" width="${SPARK_W}" height="${SPARK_H}"><title>${input.title}</title><path class="then" d="${sparkPath(then, max, count)}" /><path class="now" d="${sparkPath(now, max, count)}" /></svg>`;
}
