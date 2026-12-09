// Plain functions: no I/O. One server-side SVG bar chart per series, and the same figures as a table (R43).
import { renderChange } from "./change-mark";
import { comparisonPath } from "./comparison-line";
import { formatDayShort, timeAs } from "./dates";
import { html, type SafeHtml } from "./escape";
import { renderExplain } from "./explain";
import { AXIS_STEPS, scaleTop } from "./scale";
import {
  changeValue,
  formatNumber,
  formatPoint,
  formatValue,
  NO_DATA,
  NOT_LISTED,
  NOT_YET,
  type Point,
} from "./series";
import { renderStateMark, stateOfClass } from "./state-mark";
import { plain, type TermKey } from "./terms";

// R102: the drawing is the plot alone. Axis and bucket labels are text around it, laid out by the style sheet.
const WIDTH = 640;
const HEIGHT = 184;
const LEFT = 0;
const RIGHT = 0;
const TOP = 0;
const PLOT_W = WIDTH - LEFT - RIGHT;
const PLOT_H = HEIGHT - TOP;
const BASE = TOP + PLOT_H;

function n(value: number): number {
  return Number(value.toFixed(2));
}

/** Faint horizontal lines at each quarter of the plot: the same for every chart. */
const GUIDE = html`<line class="guide" display="none" x1="${LEFT}" y1="${TOP}" x2="${LEFT}" y2="${BASE}" />
`;

/** R83: the plot's left edge and width in viewBox units, from which the script finds the bucket under a pointer. */
const PLOT = html`data-plot-left="${LEFT}" data-plot-width="${PLOT_W}"`;

const GRID = html`<g class="grid">
${[0.25, 0.5, 0.75, 1].map((f) => html`<line x1="${LEFT}" y1="${n(BASE - f * PLOT_H)}" x2="${WIDTH - RIGHT}" y2="${n(BASE - f * PLOT_H)}" />\n`)}</g>`;

/** R103: a label on every grid line, from the top down to zero. */
export function axisLabels(top: number, write: (value: number) => string, zero = "0"): SafeHtml {
  const values = Array.from({ length: AXIS_STEPS }, (_, i) =>
    Number(((top * (AXIS_STEPS - i)) / AXIS_STEPS).toPrecision(12)),
  );
  return html`<div class="y-axis">${values.map((v) => html`<span>${write(v)}</span>`)}<span>${zero}</span></div>`;
}

/** A figure on the value axis of a count: a half or a quarter is not cut to a whole number. */
export function countAxis(value: number): string {
  return Number.isInteger(value) ? formatNumber(value) : String(value);
}

/** R102, R103: the value labels (top, middle, zero) as text beside the plot; the bucket labels (first, middle, last) as text under it. */
function frame(input: {
  readonly plot: SafeHtml;
  readonly max: number;
  readonly axis?: ((value: number) => string) | undefined;
  readonly points: readonly Point[];
  readonly extra?: SafeHtml | null;
  /** The chart of the Traffic card: no reading beside the bucket, and day-and-month ticks. */
  readonly bare?: boolean;
  /** R273: hourly buckets over one day: the axis shows hours (first with its date, midnight, last). */
  readonly hours?: boolean;
  /** How the axis writes zero, when it is not a bare 0 (a share reads 0%). */
  readonly zero?: string;
}): SafeHtml {
  const write = input.axis === undefined || input.axis === formatNumber ? countAxis : input.axis;
  // R140: a date is a time element with its ISO form, never bare text.
  // R102: a label that carries a time is the date over the time, each kept whole, in one time element.
  const tick = (p: Point | undefined): SafeHtml | null => {
    if (p === undefined) return null;
    // I6: the Traffic chart's labels are the day and month alone, in every grain ("2 Nov").
    if (input.bare === true && p.key.length >= 10)
      return timeAs(p.key, formatDayShort(p.key.slice(0, 10)));
    const text = p.tick ?? p.label;
    const at = text.lastIndexOf(", ");
    return at < 0
      ? timeAs(p.key, text)
      : timeAs(
          p.key,
          html`<span class="tick-date">${text.slice(0, at)}</span><span class="tick-time">${text.slice(at + 2)}</span>`,
        );
  };
  const { points } = input;
  if (input.hours === true && points.length > 2) {
    const ticks = hourTicks(points);
    return html`<div class="chart">
${axisLabels(input.max, write, input.zero)}
<div class="plot">
${input.plot}
${input.extra ?? null}</div>
<div class="x-axis hours"><span>${ticks.first}</span><span${ticks.at === null ? null : html` class="on-${String(ticks.at)}"`}>${ticks.midnight}</span><span>${ticks.last}</span></div>
</div>`;
  }
  const middle = points.length > 2 ? tick(points[Math.floor(points.length / 2)]) : null;
  const last = points.length > 1 ? tick(points[points.length - 1]) : null;
  return html`<div class="chart">
${axisLabels(input.max, write, input.zero)}
<div class="plot">
${input.plot}
${input.extra ?? null}${
  input.bare === true
    ? null
    : html`<p class="reading" aria-hidden="true" hidden></p>
`
}</div>
<div class="x-axis"><span>${tick(points[0])}</span><span>${middle}</span><span>${last}</span></div>
</div>`;
}

/** The hour of an hourly bucket key ("2026-06-14T12:00Z" is "12:00"). */
const hourText = (p: Point): string => `${p.key.slice(11, 13)}:00`;

/**
 * R273: the labels of an hours axis: the first hour with its date, midnight (placed at its own
 * bucket, in whole percents of the plot) and the last hour. Midnight is empty when it would repeat the first or last label or sit within two buckets of either.
 */
export function hourTicks(points: readonly Point[]): {
  readonly first: SafeHtml | null;
  readonly midnight: SafeHtml | null;
  readonly at: number | null;
  readonly last: SafeHtml | null;
} {
  const [head, tail] = [points[0], points[points.length - 1]];
  // Within two buckets of either end, midnight's label would run into the end label.
  const m = points.findIndex(
    (p, i) => i > 2 && i < points.length - 2 && p.key.slice(11, 13) === "00",
  );
  const mid = points[m];
  return {
    first:
      head === undefined
        ? null
        : timeAs(head.key, `${formatDayShort(head.key.slice(0, 10))}, ${hourText(head)}`),
    midnight: mid === undefined ? null : timeAs(mid.key, hourText(mid)),
    at: mid === undefined ? null : Math.round(((m + 0.5) / points.length) * 100),
    last: tail === undefined || points.length < 2 ? null : timeAs(tail.key, hourText(tail)),
  };
}

/**
 * R105: one circle per drawn series, hidden as served; the script moves it to the bucket read.
 * `ys` is the height of that series at each bucket in viewBox units, null where it has none.
 */
function readMarks(
  series: readonly { readonly cls: string; readonly ys: readonly (number | null)[] }[],
): SafeHtml {
  return html`${series
    .filter((s) => s.ys.some((y) => y !== null))
    .map(
      (s) =>
        html`<circle class="read ${s.cls}" display="none" cx="0" cy="0" r="4" data-y="${s.ys.map((y) => (y === null ? "-" : String(y))).join(" ")}" />\n`,
    )}`;
}

/** One entry of a legend: `cls` picks the colour and shape of its dot. */
export interface LegendItem {
  readonly cls: string;
  readonly label: string | SafeHtml;
}

/** The marks a series uses besides its bars, for the legend: only those its points really have. */
export function stateItems(points: readonly Point[]): LegendItem[] {
  const items: LegendItem[] = [];
  if (points.some((p) => !p.pending && p.value !== null && p.estimate))
    items.push({ cls: "k-estimate", label: plain("estimate") });
  if (points.some((p) => !p.pending && p.value !== null && p.partial))
    items.push({ cls: "k-partial", label: plain("incomplete") });
  if (points.some((p) => !p.pending && p.value === null && p.unlisted !== true))
    items.push({ cls: "k-gap", label: NO_DATA });
  if (points.some((p) => p.unlisted === true)) items.push({ cls: "k-unlisted", label: NOT_LISTED });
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

/** The mark of a bucket without a figure, or null for one with a figure. */
function missingKind(p: Point | undefined): "pending" | "unlisted" | "gap" | null {
  if (p === undefined || !(p.pending || p.value === null)) return null;
  return p.pending ? "pending" : p.unlisted === true ? "unlisted" : "gap";
}

/** The class of a bar with a figure: the one set of marks of every bar chart (R292). */
function barClass(point: Point, tone: string | null = null): string {
  return point.value === 0
    ? "bar zero"
    : `bar${point.estimate ? " estimate" : ""}${point.partial ? " partial" : ""}${tone === null ? "" : ` ${tone}`}`;
}

function bar(
  point: Point,
  x: number,
  width: number,
  max: number,
  format: Format = formatPoint,
  /** In a run drawn as one outlined box: the bucket keeps its fill and readout, not an edge. */
  thin = false,
  /** R283: a class of the style sheet that colours this bar; none keeps the accent. */
  tone: string | null = null,
): SafeHtml {
  const label = `${point.label}: ${format(point)}`;
  const edge = thin ? " thin" : "";
  if (point.pending) {
    return html`<rect class="pending${edge}" fill="none" x="${x}" y="${TOP}" width="${width}" height="${PLOT_H}" data-label="${label}"><title>${NOT_YET}</title></rect>`;
  }
  if (point.value === null && point.unlisted === true) {
    // R69: not listed is its own mark, as tall as the chart: neither a zero nor a gap of no data.
    return html`<rect class="unlisted${edge}" fill="none" x="${x}" y="${TOP}" width="${width}" height="${PLOT_H}" data-label="${label}"><title>${NOT_LISTED}</title></rect>`;
  }
  if (point.value === null) {
    // A gap is its own mark, as tall as the chart, so that it cannot be taken for a zero.
    return html`<rect class="gap${edge}" fill="none" x="${x}" y="${TOP}" width="${width}" height="${PLOT_H}" data-label="${label}"><title>${NO_DATA}</title></rect>`;
  }
  const height = max === 0 ? 0 : n((point.value / max) * PLOT_H);
  const kind = barClass(point, tone);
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
  /** R283: lines across the plot with no label (a legend names them), each in the style of its class. */
  readonly limits?: readonly { readonly value: number; readonly cls: string }[];
  /** R283: the colour of each bar, a class of the style sheet; without it every bar takes the accent. */
  readonly toneOf?: (point: Point) => string;
  /** The plot fills the width of its box, as the stacked chart does. */
  readonly stretch?: boolean;
  /** How the axis writes zero, when it is not a bare 0. */
  readonly zero?: string;
}): SafeHtml {
  const { points } = input;
  // Headroom above the threshold keeps its line and label inside the chart when no bar reaches it.
  const max =
    input.axisMax ??
    scaleTop(
      [
        ...points.map((p) => p.value),
        input.threshold === undefined ? null : input.threshold.value * 1.15,
      ],
      { whole: input.axis === undefined || input.axis === formatNumber },
    );
  const lineY =
    input.threshold === undefined || max === 0
      ? null
      : n(BASE - (input.threshold.value / max) * PLOT_H);
  const line =
    input.threshold === undefined || lineY === null
      ? null
      : html`<line class="threshold" x1="${LEFT}" y1="${lineY}" x2="${WIDTH - RIGHT}" y2="${lineY}" stroke="currentColor" />
`;
  // The threshold's label is text over the plot, put at the line's height in whole percents by a class.
  const thresholdLabel =
    input.threshold === undefined || lineY === null
      ? null
      : html`<span class="threshold-label at-${Math.round((lineY / PLOT_H) * 100)}">${input.threshold.label}</span>
`;
  const limitLines = (input.limits ?? []).map((l) => {
    const y = n(BASE - (Math.min(l.value, max) / max) * PLOT_H);
    return html`<line class="limit ${l.cls}" x1="${LEFT}" y1="${y}" x2="${WIDTH - RIGHT}" y2="${y}" />
`;
  });
  const step = PLOT_W / Math.max(points.length, 1);
  const width = n(Math.max(step * 0.8, 0.5));
  const bars = points.map((point, i) =>
    bar(
      point,
      n(LEFT + i * step + (step - width) / 2),
      width,
      max,
      input.format,
      false,
      input.toneOf?.(point) ?? null,
    ),
  );
  const marks = readMarks([
    {
      cls: "bar",
      ys: points.map((p) =>
        p.pending || p.value === null || max === 0 ? null : n(BASE - (p.value / max) * PLOT_H),
      ),
    },
  ]);
  const svg = html`<svg role="img" ${PLOT} viewBox="0 0 ${WIDTH} ${HEIGHT}" width="${WIDTH}" height="${HEIGHT}"${input.stretch === true ? html` preserveAspectRatio="none"` : null}>
<title>${input.title}</title>
<desc>${input.description}</desc>
${GRID}
${GUIDE}<g class="axis">
<line x1="${LEFT}" y1="${BASE}" x2="${WIDTH - RIGHT}" y2="${BASE}" />
</g>
${bars.map((b) => html`${b}\n`)}${limitLines}${line}${marks}</svg>`;
  return frame({
    plot: svg,
    max,
    axis: input.axis,
    points,
    extra: thresholdLabel,
    ...(input.zero === undefined ? {} : { zero: input.zero }),
  });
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
  return html`<div class="tablebox">
<table>
<caption>${input.caption}</caption>
<thead><tr><th scope="col">${input.period}</th><th scope="col">${input.measure}</th></tr></thead>
<tbody>
${input.points.map((p) => html`<tr><th scope="row">${timeAs(p.key, p.label)}</th><td data-label="${input.measure}">${format(p)}</td></tr>\n`)}</tbody>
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
  /** The name the readout uses, whole; without it a long name is cut to READ_NAME. */
  readonly short?: string;
  readonly cls: string;
  readonly points: readonly Point[];
}

/** One `<svg>` of stacked bars over the same buckets, one segment per series; gaps and pending buckets as in `renderChart`. */
export function renderSeriesChart(input: {
  readonly title: string;
  readonly description: string;
  readonly series: readonly NamedSeries[];
  /** Stretch the drawing to the box it is given, in both directions. */
  readonly stretch?: boolean;
}): SafeHtml {
  const first = input.series[0]?.points ?? [];
  const sums = first.map((_, i) =>
    input.series.reduce((sum, s) => sum + (s.points[i]?.value ?? 0), 0),
  );
  const max = scaleTop(sums, { whole: true });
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
  const ys = input.series.map((_, k) =>
    first.map((head, i) => {
      if (head.pending || head.value === null || max === 0) return null;
      const upTo = input.series
        .slice(0, k + 1)
        .reduce((sum, t) => sum + (t.points[i]?.value ?? 0), 0);
      return n(BASE - (upTo / max) * PLOT_H);
    }),
  );
  const marks = readMarks(input.series.map((s, k) => ({ cls: s.cls, ys: ys[k] ?? [] })));
  const svg = html`<svg role="img" ${PLOT} viewBox="0 0 ${WIDTH} ${HEIGHT}" width="${WIDTH}" height="${HEIGHT}"${input.stretch === true ? html` preserveAspectRatio="none"` : null}>
<title>${input.title}</title>
<desc>${input.description}</desc>
${GRID}
${GUIDE}<g class="axis">
<line x1="${LEFT}" y1="${BASE}" x2="${WIDTH - RIGHT}" y2="${BASE}" />
</g>
${bars.map((b) => html`${b}\n`)}${marks}</svg>`;
  return frame({ plot: svg, max, points: first });
}

/** A series name as text, or as an emphasised app label when it is not a stored value. */
export function ownLabel(s: { readonly name: string; readonly own?: boolean }): SafeHtml {
  return s.own ? html`<em class="own">${s.name}</em>` : html`${s.name}`;
}

/** The longest series name a readout names, ellipsis included: eight of them and the total fit its fixed height. */
export const READ_NAME = 6;

/** The figures of a stacked chart as text: one row per bucket, one column per series, then their total. */
export function renderSeriesTable(input: {
  readonly caption: string;
  readonly period: string;
  readonly series: readonly {
    readonly name: string;
    readonly own?: boolean;
    /** The name the readout uses, whole; without it a long name is cut to READ_NAME. */
    readonly short?: string;
    /** False for a series the chart does not draw: its column is in the table but not in the readout. Default true. */
    readonly read?: boolean;
    readonly points: readonly Point[];
  }[];
}): SafeHtml {
  const first = input.series[0]?.points ?? [];
  const total = (i: number): string => {
    const own = input.series.map((s) => s.points[i]).filter((p): p is Point => p !== undefined);
    const live = own.filter((p) => !p.pending && p.value !== null);
    const head = own[0];
    if (live.length === 0) return head === undefined ? NO_DATA : formatPoint(head);
    return formatValue(
      live.reduce((sum, p) => sum + (p.value ?? 0), 0),
      live.some((p) => p.estimate),
      live.some((p) => p.partial),
    );
  };
  // R83: the heads marked `data-read` are the columns the readout names, in this order; the rest stay in the table only. The row head carries the total of the bucket, which the chart also stacks.
  const head = (s: (typeof input.series)[number]) => {
    if (s.read === false) return html`<th scope="col">${ownLabel(s)}</th>`;
    // A name longer than the readout can hold is cut for the reading only; the head and the table keep it whole.
    const cut =
      s.short !== undefined
        ? s.short
        : Array.from(s.name).length > READ_NAME
          ? `${Array.from(s.name)
              .slice(0, READ_NAME - 1)
              .join("")}…`
          : s.name;
    return html`<th scope="col" data-read="${cut}">${ownLabel(s)}</th>`;
  };
  return html`<div class="tablebox">
<table>
<caption>${input.caption}</caption>
<thead><tr><th scope="col">${input.period}</th>${input.series.map(head)}<th scope="col" data-read="total">${plain("total")}</th></tr></thead>
<tbody>
${first.map((p, i) => html`<tr><th scope="row">${timeAs(p.key, p.label)}</th>${input.series.map((s) => html`<td data-label="${s.name}">${s.points[i] === undefined ? NO_DATA : formatPoint(s.points[i])}</td>`)}<td data-label="${plain("total")}">${total(i)}</td></tr>\n`)}</tbody>
</table>
</div>`;
}

/** A partial bucket with no bucket with data before it has no segment into it: it gets a marker. */
function isLone(points: readonly Point[], i: number): boolean {
  return points[i]?.partial === true && points[i - 1]?.value == null;
}

/** The legend of the Traffic line chart: the two lines, then only the marks its points really use. */
export function lineItems(
  current: readonly Point[],
  previous: readonly Point[] | null,
  open = -1,
): LegendItem[] {
  const items: LegendItem[] = [{ cls: "k-now", label: plain("thisPeriod") }];
  // The dashed line is drawn only where the preceding range has a bucket with data.
  if (previous?.slice(0, current.length).some((p) => p.value !== null))
    items.push({ cls: "k-before", label: plain("periodBefore") });
  const drawn = current.filter((p) => !p.pending && p.value !== null);
  if (drawn.some((p) => p.estimate)) items.push({ cls: "k-marker", label: plain("estimate") });
  // R104: the unfinished bucket is a hollow marker, named so far; the partial marks follow, each form with its own key.
  const isOpen = (p: Point) => current.indexOf(p) === open;
  if (drawn.some(isOpen)) items.push({ cls: "k-open", label: plain("soFar") });
  if (drawn.some((p) => p.partial && !isOpen(p) && !isLone(current, current.indexOf(p))))
    items.push({ cls: "k-dash", label: plain("incomplete") });
  if (drawn.some((p) => p.partial && !isOpen(p) && isLone(current, current.indexOf(p))))
    items.push({ cls: "k-lone", label: plain("incomplete") });
  if (current.some((p) => !p.pending && p.value === null && p.unlisted !== true))
    items.push({ cls: "k-gap", label: NO_DATA });
  if (current.some((p) => p.unlisted === true))
    items.push({ cls: "k-unlisted", label: NOT_LISTED });
  if (current.some((p) => p.pending)) items.push({ cls: "k-pending", label: NOT_YET });
  return items;
}

/**
 * R104: a figure of the unfinished bucket says "so far" in its marks: "(so far)", "(incomplete, so
 * far)", "(estimate, so far)" or "(estimate, incomplete, so far)". A stored incomplete mark is kept.
 */
export function soFarText(text: string): string {
  return /\((?:estimate|incomplete)[^)]*\)$/.test(text)
    ? `${text.slice(0, -1)}, ${plain("soFar")})`
    : `${text} (${plain("soFar")})`;
}

interface Strokes {
  readonly solid: string;
  readonly dashed: string;
  readonly area: string;
}

/**
 * The paths through the values: a run of buckets with data is one stroke, a missing bucket ends
 * it, a run of one is a dot. The segment into a bucket in `dashedInto` is a separate dashed stroke.
 */
function strokes(
  values: readonly (number | null)[],
  dashedInto: readonly boolean[],
  x: (i: number) => number,
  y: (value: number) => number,
  base = BASE,
): Strokes {
  let solid = "";
  let dashed = "";
  let area = "";
  const at = (i: number) => `${x(i)} ${y(values[i] ?? 0)}`;
  let i = 0;
  while (i < values.length) {
    if (values[i] == null) {
      i++;
      continue;
    }
    const start = i;
    while (i + 1 < values.length && values[i + 1] != null) i++;
    const end = i++;
    if (end === start) {
      solid += `M${at(start)}h.01 `;
      continue;
    }
    let pen = -1;
    let outline = `M${x(start)} ${base}L${at(start)}`;
    for (let k = start + 1; k <= end; k++) {
      outline += `L${at(k)}`;
      if (dashedInto[k]) {
        dashed += `M${at(k - 1)}L${at(k)} `;
        continue;
      }
      solid += `${pen === k - 1 ? "" : `M${at(k - 1)}`}L${at(k)} `;
      pen = k;
    }
    area += `${outline}L${x(end)} ${base}Z `;
  }
  return { solid: solid.trim(), dashed: dashed.trim(), area: area.trim() };
}

/**
 * R66, R39, R40, R41, R104: one `<svg>` of a measure as a solid line with a soft area under it, over
 * the preceding range as a dashed line, on one scale. A missing bucket breaks the line and keeps
 * its full-height box (R39); an estimate bucket has a hollow marker (R41); the segment into a
 * partial bucket is dashed. The bucket at `open`, the one not over yet, is a hollow marker at its
 * value with no segment into it. Every position is an attribute; there is no style attribute and
 * no script.
 */
export function renderLineChart(input: {
  readonly title: string;
  readonly description: string;
  readonly current: readonly Point[];
  /** Null for a range with no preceding range: no dashed line. */
  readonly previous: readonly Point[] | null;
  readonly format?: Format;
  readonly axis?: (value: number) => string;
  /** The index of the bucket that is not over yet; none when absent. */
  readonly open?: number;
}): SafeHtml {
  const { current } = input;
  const openAt = input.open ?? -1;
  const isOpen = (i: number) => {
    const point = current[i];
    return i === openAt && point !== undefined && !point.pending && point.value !== null;
  };
  // Buckets are paired by index: a preceding bucket past the last current one is not drawn.
  const previous = (input.previous ?? []).slice(0, current.length);
  const max = scaleTop(
    [...current, ...previous].map((p) => p.value),
    {
      whole: input.axis === undefined || input.axis === formatNumber,
    },
  );
  const step = PLOT_W / Math.max(current.length, 1);
  const x = (i: number) => n(LEFT + (i + 0.5) * step);
  const y = (value: number) => (max === 0 ? BASE : n(BASE - (value / max) * PLOT_H));
  const width = n(Math.max(step * 0.8, 0.5));
  // Hourly ranges have many buckets close together: the markers shrink with the step.
  const radius = n(Math.min(5, Math.max(1.5, step / 3)));
  const format = input.format ?? formatPoint;
  const boxes: SafeHtml[] = [];
  const markers: SafeHtml[] = [];
  // Hourly buckets are too narrow for an edge each: a run of the same missing kind is one outlined
  // box, and each bucket in it keeps its fill and its readout without an edge of its own.
  const thin = step < 6;
  for (const [i, point] of current.entries()) {
    if (point.pending || point.value === null) {
      if (!thin) {
        const box = bar(point, n(LEFT + i * step + (step - width) / 2), width, max, input.format);
        boxes.push(html`${box}\n`);
        continue;
      }
      boxes.push(html`${bar(point, n(LEFT + i * step), n(step), max, input.format, true)}\n`);
      const kind = missingKind(point);
      if (missingKind(current[i - 1]) !== kind) {
        let end = i;
        while (missingKind(current[end + 1]) === kind) end++;
        boxes.push(
          html`<rect class="${kind ?? ""} run" fill="none" x="${n(LEFT + i * step)}" y="${TOP}" width="${n((end - i + 1) * step)}" height="${PLOT_H}" aria-hidden="true" />\n`,
        );
      }
    } else {
      // A partial bucket that starts a run has no dashed segment into it: it gets a dashed marker.
      const lone = !isOpen(i) && isLone(current, i);
      if (point.estimate || lone || isOpen(i)) {
        const kind = `marker${isOpen(i) ? " so-far" : lone ? " partial" : ""}`;
        const text = isOpen(i) ? soFarText(format(point)) : format(point);
        markers.push(
          html`<circle class="${kind}" cx="${x(i)}" cy="${y(point.value)}" r="${radius}" data-label="${`${point.label}: ${text}`}" />\n`,
        );
      }
    }
  }
  const now = strokes(
    current.map((p, i) => (isOpen(i) ? null : p.value)),
    current.map((p, i) => p.partial && !isOpen(i)),
    x,
    y,
  );
  const then = comparisonPath(
    previous.map((p) => p.value),
    x,
    y,
  );
  const path = (cls: string, d: string) =>
    d === "" ? null : html`<path class="${cls}" d="${d}" />\n`;
  const marks = readMarks([
    { cls: "then", ys: previous.map((p) => (p.pending || p.value === null ? null : y(p.value))) },
    { cls: "now", ys: current.map((p) => (p.pending || p.value === null ? null : y(p.value))) },
  ]);
  const svg = html`<svg class="line-chart" role="img" ${PLOT} viewBox="0 0 ${WIDTH} ${HEIGHT}" width="${WIDTH}" height="${HEIGHT}">
<title>${input.title}</title>
<desc>${input.description}</desc>
${GRID}
${GUIDE}<g class="axis">
<line x1="${LEFT}" y1="${BASE}" x2="${WIDTH - RIGHT}" y2="${BASE}" />
</g>
${boxes}${path("area", now.area)}${path("then", then.line)}${path("then dot", then.dots)}${path("now", now.solid)}${path("now partial", now.dashed)}${markers}${marks}</svg>`;
  return frame({ plot: svg, max, axis: input.axis, points: current });
}

/** The two drawings of a count per bucket (R289, R290). */
export type ChartType = "bars" | "line";

// R158: the Traffic chart is drawn in a box of 1000 by 260 units, stretched to its card; every
// stroke keeps its width and a marker is a point with a round cap, so nothing is distorted.
const M_W = 1000;
const M_H = 260;

/**
 * R158, R39, R41, R104: the chart of the Traffic card: the range as a line over a soft area, the
 * preceding range as a dashed line, on one scale. A missing bucket breaks the line and keeps its
 * full-height box; the segment into a partial bucket is dashed, and the bucket not over yet has no
 * segment into it. The board draws no marker: the marks are in the figures of the table. The pointer rule is hidden as served and
 * moved by the script. No style attribute, no script.
 */
export function renderMeasureChart(input: {
  readonly title: string;
  readonly description: string;
  readonly current: readonly Point[];
  readonly previous: readonly Point[] | null;
  readonly format: Format;
  /** Writes a value on the value axis; a count when absent. */
  readonly axis?: (value: number) => string;
  readonly open: number;
  /** R271: the multiple of the peak bucket, written beside its point; none when there is no peak. */
  readonly tag?: { readonly index: number; readonly text: string };
  /** R272: the first day with stored data, for the band before it ("12 Jun"); the first bucket with a figure when absent. */
  readonly storedFrom?: string | null;
  /** R273: hourly buckets over one day: the axis shows hours. */
  readonly hours?: boolean;
  /** R289, R290: bars (the default) or a line over an area. */
  readonly type?: ChartType;
}): SafeHtml {
  const { current } = input;
  const bars = input.type !== "line";
  const lead = missingLead(current);
  const isOpen = (i: number) => {
    const point = current[i];
    return i === input.open && point !== undefined && !point.pending && point.value !== null;
  };
  const previous = (input.previous ?? []).slice(0, current.length);
  const top = scaleTop(
    [...current, ...previous].map((p) => p.value),
    {
      whole: input.axis === undefined || input.axis === formatNumber,
    },
  );
  const step = M_W / Math.max(current.length, 1);
  const x = (i: number) => n((i + 0.5) * step);
  const y = (value: number) => n(M_H - (value / top) * M_H);
  const width = n(Math.max(step * 0.8, 0.5));
  const boxes: SafeHtml[] = [];
  // Hourly buckets are too narrow for an edge each: a run of the same missing kind is one outlined
  // box, and each bucket in it keeps its fill and its readout without an edge of its own.
  const thin = step < 6;
  // R272: the buckets before the first stored one are one band, not a box each.
  if (lead > 0) {
    boxes.push(
      html`<rect class="band" fill="none" x="0" y="0" width="${n(lead * step)}" height="${M_H}"><title>${NO_DATA}</title></rect>
<path class="band-edge" d="M${n(lead * step)} 0V${M_H}" />
`,
    );
  }
  for (const [i, point] of current.entries()) {
    if (bars || i < lead) continue;
    const label = `${point.label}: ${input.format(point)}`;
    const kind = missingKind(point);
    if (kind === null) continue;
    const at = thin ? n(i * step) : n(i * step + (step - width) / 2);
    boxes.push(
      html`<rect class="${kind}${thin ? " thin" : ""}" fill="none" x="${at}" y="0" width="${thin ? n(step) : width}" height="${M_H}" data-label="${label}"><title>${point.pending ? NOT_YET : point.unlisted === true ? NOT_LISTED : NO_DATA}</title></rect>
`,
    );
    if (thin && missingKind(current[i - 1]) !== kind) {
      let end = i;
      while (missingKind(current[end + 1]) === kind) end++;
      boxes.push(
        html`<rect class="${kind} run" fill="none" x="${n(i * step)}" y="0" width="${n((end - i + 1) * step)}" height="${M_H}" aria-hidden="true" />
`,
      );
    }
  }
  const now = strokes(
    current.map((p, i) => (isOpen(i) ? null : p.value)),
    current.map((p, i) => p.partial && !isOpen(i)),
    x,
    y,
    M_H,
  );
  const then = comparisonPath(
    previous.map((p) => p.value),
    x,
    y,
  );
  const path = (cls: string, d: string) =>
    d === ""
      ? null
      : html`<path class="${cls}" d="${d}" />
`;
  const layer = bars ? barLayer(input, lead, top, thin) : null;
  const svg = html`${layer === null ? null : layer.svg}<svg class="measure-chart" role="img" data-plot-left="0" data-plot-width="${M_W}" viewBox="0 0 ${M_W} ${M_H}" preserveAspectRatio="none">
<title>${input.title}</title>
<desc>${input.description}</desc>
${
  bars
    ? null
    : html`<defs><linearGradient id="measure-area" x1="0" y1="0" x2="0" y2="1"><stop class="area-top" offset="0" /><stop class="area-bottom" offset="1" /></linearGradient></defs>
<path class="guides" d="M0 ${M_H / 4}H${M_W}M0 ${M_H / 2}H${M_W}M0 ${(M_H * 3) / 4}H${M_W}" />
<path class="baseline" d="M0 ${M_H - 0.5}H${M_W}" />
`
}${boxes}${path("then", then.line)}${path("then dot", then.dots)}${
  bars || now.area === ""
    ? null
    : html`<path class="soft" fill="url(#measure-area)" d="${now.area}" />
`
}${bars ? null : path("now", now.solid)}${bars ? null : path("now partial", now.dashed)}<line class="guide" display="none" x1="0" y1="0" x2="0" y2="${M_H}" />
</svg>`;
  const first = current[lead];
  const before =
    input.storedFrom === undefined || input.storedFrom === null
      ? (first?.key.slice(0, 10) ?? "")
      : input.storedFrom;
  return frame({
    plot: svg,
    max: top,
    axis: input.axis,
    points: current,
    bare: true,
    ...(input.hours === true ? { hours: true } : {}),
    extra: html`${lead > 0 ? bandMark(lead / Math.max(current.length, 1), before) : null}${
      input.tag === undefined
        ? null
        : layer === null
          ? peakTag(input.tag, current, y(current[input.tag.index]?.value ?? 0))
          : barTag(input.tag, current, top, layer.half)
    }${layer === null ? null : layer.marks}`,
  });
}

/** R291: up to this many buckets a bar is 80% of its bucket; past it the bars touch. */
const GAP_LIMIT = 90;

/** A length in percent of the plot, to three decimals. */
function pc(value: number): string {
  return `${Number(value.toFixed(3))}%`;
}

/**
 * R289, R291, R292, R293, R294: the bars of the Traffic chart, drawn in an svg of their own laid
 * under the chart's, in percent of the plot, so that a bar's corners stay round whatever the
 * stretch of the chart. Every bucket is one rect (a bucket with no figure is the full-height box of
 * its state, as in `bar()`); the bucket not over yet is an incomplete bar. `half` is half a bar's
 * width in percent of the plot, from which the peak tag finds its place. `marks` is the dot the
 * script moves along the comparison line, over the chart.
 */
function barLayer(
  input: {
    readonly current: readonly Point[];
    readonly previous: readonly Point[] | null;
    readonly format: Format;
    readonly open: number;
  },
  lead: number,
  top: number,
  thin: boolean,
): { readonly svg: SafeHtml; readonly marks: SafeHtml; readonly half: number } {
  const { current } = input;
  const cell = 100 / Math.max(current.length, 1);
  const touching = current.length > GAP_LIMIT;
  const width = touching ? cell : cell * 0.8;
  const rects: SafeHtml[] = [];
  const high = (point: Point) => (top === 0 ? 0 : ((point.value ?? 0) / top) * 100);
  for (const [i, point] of current.entries()) {
    if (i < lead) continue;
    const label = `${point.label}: ${input.format(point)}`;
    const kind = missingKind(point);
    const x = pc(thin && kind !== null ? i * cell : i * cell + (cell - width) / 2);
    if (kind !== null) {
      const w = pc(thin ? cell : width);
      const title = point.pending ? NOT_YET : point.unlisted === true ? NOT_LISTED : NO_DATA;
      rects.push(
        html`<rect class="${kind}${thin ? " thin" : ""}" fill="none" data-i="${i}" x="${x}" y="0" width="${w}" height="100%" data-label="${label}"><title>${title}</title></rect>
`,
      );
      if (thin && missingKind(current[i - 1]) !== kind) {
        let end = i;
        while (missingKind(current[end + 1]) === kind) end++;
        rects.push(
          html`<rect class="${kind} run" fill="none" x="${pc(i * cell)}" y="0" width="${pc((end - i + 1) * cell)}" height="100%" aria-hidden="true" />
`,
        );
      }
      continue;
    }
    // R293: the bucket not over yet is an incomplete bar at its figure so far.
    const unfinished = i === input.open;
    const drawn = unfinished ? { ...point, partial: true } : point;
    const h = high(point);
    rects.push(
      html`<rect class="${barClass(drawn)}" data-i="${i}" x="${x}" y="${pc(100 - h)}" width="${pc(width)}" height="${pc(h)}" />
`,
    );
  }
  const guides = [25, 50, 75].map(
    (f) => html`<line class="guides" x1="0" x2="100%" y1="${f}%" y2="${f}%" />\n`,
  );
  const svg = html`<svg class="bars${touching ? " touching" : ""}" aria-hidden="true" focusable="false">
${guides}${rects}<line class="baseline" x1="0" x2="100%" y1="100%" y2="100%" />
</svg>
`;
  // R294: where the preceding range is drawn, a dot on its line at the bucket read.
  const ys = (input.previous ?? [])
    .slice(0, current.length)
    .map((p) => (p.pending || p.value === null ? null : n(100 - high(p))));
  const marks = ys.some((v) => v !== null)
    ? html`<svg class="read-marks" aria-hidden="true" focusable="false"><circle class="read then" data-pct="" display="none" cx="0" cy="0" r="4" data-y="${ys.map((v) => (v === null ? "-" : String(v))).join(" ")}" /></svg>
`
    : html``;
  return { svg, marks, half: width / 2 };
}

/**
 * R306: the multiple of the peak with bars: no dot; the tag sits at the top of the peak bar, 6 px
 * clear of its edge, on the right of it, or on its left where the right has no room (past 85% of
 * the plot, and on a narrow screen past the middle). Both boxes are written where the side depends
 * on the screen; the style sheet shows one.
 */
function barTag(
  tag: { readonly index: number; readonly text: string },
  points: readonly Point[],
  top: number,
  half: number,
): SafeHtml {
  const centre = ((tag.index + 0.5) / Math.max(points.length, 1)) * 100;
  const value = points[tag.index]?.value ?? 0;
  const y = pc(top === 0 ? 100 : 100 - (value / top) * 100);
  const box = (side: "r" | "l", extra: string) =>
    html`<foreignObject class="peak-box edge-${side}${extra}" x="${pc(side === "r" ? centre + half : centre - half)}" y="${y}" width="432" height="24"><div class="peak-tag"><span>${tag.text}</span></div></foreignObject>`;
  const at = centre / 100;
  const boxes =
    at > 0.85
      ? box("l", "")
      : at > 0.5
        ? html`${box("r", " wide")}${box("l", " narrow")}`
        : box("r", "");
  return html`<svg class="peak-mark" aria-hidden="true" focusable="false">${boxes}</svg>
`;
}

/** R272: "No data before" and the date, the words written once. */
export function bandText(day: string): string {
  return `No data before ${formatDayShort(day)}`;
}

/**
 * R272: how many buckets at the start have no stored figure while a later one has: the stored data
 * begins after them. A bucket not due yet, a bucket not listed and a gap after the first figure are not part of it.
 */
export function missingLead(points: readonly Point[]): number {
  let lead = 0;
  while (missingKind(points[lead]) === "gap") lead++;
  const next = points[lead];
  return next !== undefined && !next.pending && next.value !== null ? lead : 0;
}

/**
 * R272: the label of the band, drawn over the plot in percentages of it as the peak tag is. It sits
 * in the band; where the band is narrower than the text, the style sheet puts it above the plot.
 */
function bandMark(share: number, day: string): SafeHtml {
  return html`<svg class="band-mark" aria-hidden="true" focusable="false"><foreignObject x="0" y="0" width="${n(share * 100)}%" height="100%"><div class="band-box"><span class="band-label">${bandText(day)}</span></div></foreignObject></svg>
`;
}

/**
 * R271: the mark of the peak: a ring on its point and the multiple beside it, drawn over the plot in
 * percentages of it so no style or script is needed. The text is HTML, so it takes the page font and
 * is read as text; it sits beside the point, to its left where the plot ends.
 */
function peakTag(
  tag: { readonly index: number; readonly text: string },
  points: readonly Point[],
  height: number,
): SafeHtml {
  const at = (tag.index + 0.5) / Math.max(points.length, 1);
  // The multiple sits right of the point; left of it past 85% of the plot, and on a narrow screen past the middle.
  const side = at > 0.85 ? " peak-left" : at > 0.5 ? " peak-flip" : "";
  const [x, y] = [`${n(at * 100)}%`, `${n((height / M_H) * 100)}%`];
  return html`<svg class="peak-mark" aria-hidden="true" focusable="false"><circle class="peak-dot" cx="${x}" cy="${y}" r="4" /><foreignObject class="peak-box" x="${x}" y="${y}" width="432" height="24"><div class="peak-tag${side}"><span>${tag.text}</span></div></foreignObject></svg>
`;
}

/** R160: what the reading line says of a bucket: its figure with the noun, and the figure before it. */
export interface ReadingWords {
  /** What one unit is called ("visits"); empty for a figure that carries its own unit. */
  readonly noun: string;
  /** "day" or "hour": the reading says "the same day before". */
  readonly same: string;
}

export function readingLines(
  point: Point,
  before: Point | undefined,
  hasPrevious: boolean,
  format: Format,
  words: ReadingWords,
  unfinished: boolean,
): { readonly now: string; readonly before: string } {
  const figure = format(point);
  // The noun follows the number and comes before its marks: "172 visits (incomplete, so far)".
  const marked = /^(.*?)( \((?:estimate|incomplete)[^)]*\))$/.exec(figure);
  const noun = words.noun === "" || point.value === null || point.pending ? "" : ` ${words.noun}`;
  const said = marked === null ? `${figure}${noun}` : `${marked[1]}${noun}${marked[2]}`;
  const written = unfinished ? soFarText(said) : said;
  const same = `the same ${words.same} before`;
  let earlier: string;
  if (!hasPrevious) earlier = "No preceding range";
  else if (before === undefined || before.value === null) earlier = `No data for ${same}`;
  else earlier = `${format(before)} ${same}`;
  return { now: written, before: earlier };
}

/** The figures of the line chart as text: the bucket, this period, the period before and the change. */
export function renderComparisonTable(input: {
  readonly caption: string;
  readonly period: string;
  readonly measure: string;
  readonly current: readonly Point[];
  readonly previous: readonly Point[] | null;
  readonly format?: Format;
  /** The index of the bucket that is not over yet: its figures read "so far". */
  readonly open?: number;
  /**
   * R160: what the reading line says of a bucket, kept on its row for the script to copy: the value
   * with its noun, and the earlier value with "the same day before" (`same` is "day" or "hour").
   */
  readonly reading?: ReadingWords;
  /** R157: for loading speed and the not-found share, a fall is the better change. */
  readonly fallIsBetter?: boolean;
}): SafeHtml {
  const format = input.format ?? formatPoint;
  const thisHead = `${input.measure}, ${plain("thisPeriod").toLowerCase()}`;
  const rows = input.current.map((p, i) => {
    const unfinished = i === input.open && !p.pending && p.value !== null;
    const say = (text: string): string => (unfinished ? soFarText(text) : text);
    const before = input.previous === null ? undefined : input.previous[i];
    let earlier: string;
    let change: SafeHtml;
    if (input.previous === null) {
      earlier = "no preceding range";
      change = renderChange("no preceding range");
    } else {
      earlier =
        before === undefined
          ? NO_DATA
          : before.value === null
            ? before.unlisted === true
              ? NOT_LISTED
              : NO_DATA
            : format(before);
      if (p.pending) change = renderChange(NOT_YET);
      else if (p.value === null) change = renderChange(p.unlisted === true ? NOT_LISTED : NO_DATA);
      else if (before === undefined || before.value === null)
        change = renderChange("no earlier data");
      else
        change = renderChange(changeValue(p.value, before.value), {
          estimate: p.estimate || before.estimate,
          partial: p.partial || before.partial,
          ...(input.fallIsBetter === true ? { fallIsBetter: true } : {}),
          ...(unfinished ? { decorate: soFarText } : {}),
        });
    }
    const lines =
      input.reading === undefined
        ? null
        : readingLines(p, before, input.previous !== null, format, input.reading, unfinished);
    const data =
      lines === null ? null : html` data-now="${lines.now}" data-before="${lines.before}"`;
    return html`<tr${data}><th scope="row">${timeAs(p.key, p.label)}</th><td data-label="${thisHead}">${say(format(p))}</td><td data-label="${plain("periodBefore")}">${earlier}</td><td data-label="${plain("change")}">${change}</td></tr>\n`;
  });
  return html`<div class="tablebox">
<table>
<caption>${input.caption}</caption>
<thead><tr><th scope="col">${input.period}</th><th scope="col" data-read="">${thisHead}</th><th scope="col" data-read="before">${plain("periodBefore")}</th><th scope="col" data-read="change">${plain("change")}</th></tr></thead>
<tbody>
${rows}</tbody>
</table>
</div>`;
}

/** R84: the bucket with the largest figure, as text; ties go to the earliest bucket. */
export function peakOf(points: readonly Point[], format: Format = formatPoint): SafeHtml {
  let best: Point | null = null;
  for (const p of points) {
    if (p.pending || p.value === null) continue;
    if (best === null || p.value > (best.value ?? 0)) best = p;
  }
  return best === null
    ? html`${NO_RANGE_DATA}`
    : html`Peak: ${timeAs(best.key, best.label)}, ${format(best)}`;
}

/** R84: for a stacked chart, the bucket whose segments add up to the most. */
export function peakOfSeries(series: readonly { readonly points: readonly Point[] }[]): SafeHtml {
  const first = series[0]?.points ?? [];
  let best: {
    readonly key: string;
    readonly label: string;
    readonly sum: number;
    readonly marks: [boolean, boolean];
  } | null = null;
  for (const [i, head] of first.entries()) {
    const own = series.map((s) => s.points[i]).filter((p): p is Point => p !== undefined);
    const live = own.filter((p) => !p.pending && p.value !== null);
    if (live.length === 0) continue;
    const sum = live.reduce((total, p) => total + (p.value ?? 0), 0);
    if (best === null || sum > best.sum)
      best = {
        key: head.key,
        label: head.label,
        sum,
        marks: [live.some((p) => p.estimate), live.some((p) => p.partial)],
      };
  }
  if (best === null) return html`${NO_RANGE_DATA}`;
  return html`Peak: ${timeAs(best.key, best.label)}, ${formatValue(best.sum, best.marks[0], best.marks[1])}`;
}

export const NO_RANGE_DATA = "No data in this range";

/**
 * R83, R84, R105: the wrapper of every chart: the readout line (as served: the peak, on one line that
 * is cut with an ellipsis; the script writes the bucket under the pointer into it, whole, and
 * restores the peak), the chart with the same reading beside the bucket, its legend and its
 * figures inside a disclosure that opens without script.
 */
export function renderChartCard(input: {
  /** Heading and any lines under it; null when the section has them. */
  readonly heading?: SafeHtml | null;
  readonly readout: string | SafeHtml;
  readonly chart: SafeHtml;
  readonly legend?: SafeHtml | null;
  readonly table: SafeHtml;
  /**
   * R136, R138: the terms the card shows and a builder's caveats; the marks its chart and figures
   * show are added to them. The disclosure follows the figures.
   */
  readonly explain?: {
    readonly terms: readonly TermKey[];
    readonly notes?: readonly (string | SafeHtml)[];
  };
}): SafeHtml {
  const explain =
    input.explain === undefined
      ? null
      : renderExplain(input.explain.terms, {
          notes: input.explain.notes ?? [],
          scan: `${input.chart}${input.table}`,
        });
  return html`<div class="card chart-card">
${input.heading ?? null}<p class="chart-readout" aria-live="polite">${input.readout}</p>
${input.chart}
${input.legend ?? null}<details>
<summary>Figures</summary>
${input.table}
</details>
${explain === null ? null : html`${explain}\n`}</div>`;
}
