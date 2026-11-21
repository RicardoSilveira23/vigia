// Plain functions: no I/O. One server-side SVG bar chart per series, and the same figures as a table (R43).
import { html, type SafeHtml } from "./escape";
import { formatNumber, formatPoint, NO_DATA, NOT_YET, type Point } from "./series";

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

function bar(point: Point, x: number, width: number, max: number): SafeHtml {
  const label = `${point.label}: ${formatPoint(point)}`;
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

/** One `<svg>`: no style attribute, no script, nothing from another host. */
export function renderChart(input: {
  readonly title: string;
  readonly description: string;
  readonly points: readonly Point[];
}): SafeHtml {
  const { points } = input;
  const max = Math.max(0, ...points.map((p) => p.value ?? 0));
  const step = PLOT_W / Math.max(points.length, 1);
  const width = n(Math.max(step * 0.8, 0.5));
  const bars = points.map((point, i) =>
    bar(point, n(LEFT + i * step + (step - width) / 2), width, max),
  );
  const xLabel = (point: Point | undefined, x: number, anchor: string) =>
    point === undefined
      ? null
      : html`<text x="${x}" y="${HEIGHT - 8}" text-anchor="${anchor}">${point.label}</text>\n`;
  return html`<svg role="img" viewBox="0 0 ${WIDTH} ${HEIGHT}" width="${WIDTH}" height="${HEIGHT}">
<title>${input.title}</title>
<desc>${input.description}</desc>
<g class="axis">
<line x1="${LEFT}" y1="${BASE}" x2="${WIDTH - RIGHT}" y2="${BASE}" />
<text x="${LEFT - 4}" y="${BASE}" text-anchor="end">0</text>
<text x="${LEFT - 4}" y="${TOP + 8}" text-anchor="end">${formatNumber(max)}</text>
${xLabel(points[0], LEFT, "start")}${points.length > 2 ? xLabel(points[Math.floor(points.length / 2)], LEFT + PLOT_W / 2, "middle") : null}${points.length > 1 ? xLabel(points[points.length - 1], WIDTH - RIGHT, "end") : null}</g>
${bars.map((b) => html`${b}\n`)}</svg>`;
}

/** The figures of a chart as text: one row per point, a gap reading "no data". */
export function renderTable(input: {
  readonly caption: string;
  readonly period: string;
  readonly measure: string;
  readonly points: readonly Point[];
}): SafeHtml {
  return html`<div class="scroll">
<table>
<caption>${input.caption}</caption>
<thead><tr><th scope="col">${input.period}</th><th scope="col">${input.measure}</th></tr></thead>
<tbody>
${input.points.map((p) => html`<tr><th scope="row">${p.label}</th><td>${formatPoint(p)}</td></tr>\n`)}</tbody>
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
