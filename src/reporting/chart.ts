import { formatDayShort, timeAs } from "./dates";
import { html, type SafeHtml } from "./escape";
import { renderExplain } from "./explain";
import { AXIS_STEPS, scaleTop } from "./scale";
import { formatNumber, formatPoint, NO_DATA, NOT_LISTED, NOT_YET, type Point } from "./series";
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

/** A length in percent of the plot, to three decimals. */
function pc(value: number): string {
  return `${Number(value.toFixed(3))}%`;
}

/** The height of a value on the plot, in percent from its top. */
export function peakHeight(value: number, top: number): number {
  return top === 0 ? 100 : 100 - (value / top) * 100;
}

/** R320: the tag's box is 24 px high; its top is never above the plot's top edge. */
const TAG_HALF = 12;

/**
 * R316, R317, R320: the mark of a peak, one drawing for both chart types and both charts: a ring at
 * the bucket's centre on the bar's top or the line's point, and the multiple beside it, drawn over
 * the plot in percentages of it so no style or script is needed. The tag is level with the ring,
 * 6 px clear of it, on its right up to the middle of the plot and on its left past it. `y` is the
 * ring's height in percent of the plot, from the top; `heights` the heights in px the plot is drawn
 * at. A ring less than 12 px below the top puts the tag's top on that edge instead: `peak-top` at
 * every height, `peak-top-narrow` where only the phone's (the shortest) height does.
 */
export function peakMark(
  tag: { readonly index: number; readonly text: string },
  count: number,
  y: number,
  heights: readonly number[],
): SafeHtml {
  const at = (tag.index + 0.5) / Math.max(count, 1);
  const side = at > 0.5 ? "l" : "r";
  const near = heights.map((h) => (y / 100) * h < TAG_HALF);
  const clamp = near.every(Boolean) ? " peak-top" : near.some(Boolean) ? " peak-top-narrow" : "";
  const [cx, cy] = [pc(at * 100), pc(y)];
  const top = clamp === " peak-top" ? "0" : cy;
  return html`<svg class="peak-mark" aria-hidden="true" focusable="false"><circle class="peak-dot" cx="${cx}" cy="${cy}" r="4" /><foreignObject class="peak-box edge-${side}${clamp}" x="${cx}" y="${top}" width="432" height="24"><div class="peak-tag"><span>${tag.text}</span></div></foreignObject></svg>
`;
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

/** The key swatch of a series: a square for a bar. */
export const SWATCH_BAR = html`<span class="swatch pv-bar"></span>`;
/** The dashed swatch of the preceding range in a chart readout (R160, R279). */
export const SWATCH_THEN = html`<svg class="r-sw" width="16" height="4" viewBox="0 0 16 4" aria-hidden="true" focusable="false"><path class="sw-then" d="M0 2h16"/></svg>`;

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
