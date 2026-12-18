// The band's figure and chart (the look doc, Layout: The band, The figure and the chart; R335,
// R341 to R344, R348). One function draws them for every page: the measure to pick, the figure,
// the one line under it, the bars standing on the band's bottom edge across the window, the dashed
// usual line, the peak's tag, the unfinished bar apart, the date labels under the band, and the
// figures as a table. Plain functions: no I/O, no style attribute, no script.

import { changeParts } from "./change-mark";
import { html, type SafeHtml } from "./escape";
import { formatNumber } from "./series";

/** R140: a bucket key as a datetime: an hour drops its seconds (2026-12-17T17:00Z). */
export function isoOf(key: string): string {
  return key.replace(/T(\d{2}):(\d{2}):\d{2}(?:\.\d+)?Z$/, "T$1:$2Z");
}

/** One bar of the band, with what reading it puts in the place of the total (R344). */
export interface BandBar {
  /** The bucket's key, for its `time` element ("2026-12-16", "2026-12-16T14:00:00Z", "2026-12"). */
  readonly key: string;
  /** The bucket as a reading names it ("Wed 16 Dec"). */
  readonly date: string;
  /** The bucket as the label under the bars writes it ("16 Dec", "14:00", "Dec", "Today"). */
  readonly tick: string;
  /** The figure; null: nothing stored, an empty column that reads "no data". */
  readonly value: number | null;
  /** The figure as text with its marks ("~1,234 (estimate)", "no data"). */
  readonly figure: string;
  /** R340: the bar's usual; null when it has none. */
  readonly usual: number | null;
  /** R340: the bar's change against its usual, in percent; null when there is none. */
  readonly change: number | null;
  /** What the change is against, as the line reads it ("on a usual Wednesday"). */
  readonly against: string;
}

/** A measure the band can show; each is a link, the current one marked. */
export interface BandMeasure {
  readonly label: string;
  readonly href: string;
  readonly current: boolean;
}

export interface BandInput {
  /** A name for the band's ids, unique in the page ("traffic"). */
  readonly id: string;
  /** The measures above the figure; none for a figure that has only one. */
  readonly measures: readonly BandMeasure[];
  /** The total, with its marks. */
  readonly figure: string | SafeHtml;
  /** The one line under the figure: the change and what it is against. */
  readonly line: SafeHtml;
  /** The whole buckets of the range. */
  readonly bars: readonly BandBar[];
  /** R335: the day or month still being counted, drawn apart after the others; null without one. */
  readonly today: BandBar | null;
  /** R39: the buckets of a range that runs past today, not yet collected: empty columns after today. */
  readonly after?: readonly BandBar[];
  /** R341: the dashed line and its name ("day"); null without earlier figures. */
  readonly usual: { readonly value: number; readonly noun: string } | null;
  /** The peak's tag beside its bar, by its index in `bars`. */
  readonly peak: { readonly index: number; readonly text: string } | null;
  /** A fall is the better change (a speed, a share of errors). */
  readonly fallIsBetter?: boolean;
  /** The chart's name and the heads of its table. */
  readonly title: string;
  readonly period: string;
  readonly measure: string;
}

/** Past this many bars a bar takes more of its bucket, as the frame draws them. */
const DENSE = 40;

/** A height in percent of the plot, to two decimals. */
function pc(value: number): string {
  return `${Number(value.toFixed(2))}%`;
}

/** The look doc, The figure and the chart: a change is its sign and a whole percentage, in colour, without an arrow. */
export function bandChange(pct: number, fallIsBetter = false): SafeHtml {
  const { cls, text } = changeParts(pct, fallIsBetter);
  return html`<span class="chg ${cls}">${text}</span>`;
}

/**
 * The labels under the bars: a few evenly spread whole buckets (three below 700 px, five from it),
 * none at the last whole bucket when the unfinished one follows it, so two labels never meet.
 */
export function tickIndices(count: number, labels: number): number[] {
  if (count === 0) return [];
  if (count <= labels) return Array.from({ length: count }, (_, i) => i);
  return Array.from({ length: labels }, (_, j) => Math.floor(((j + 0.5) * count) / labels));
}

function column(
  bar: BandBar,
  i: number,
  top: number,
  peak: BandInput["peak"],
  cls: string,
  count: number,
): SafeHtml {
  if (bar.value === null || top === 0) {
    return html`<span class="hz-c${cls}" data-i="${String(i)}"></span>`;
  }
  const y = 100 - (bar.value / top) * 100;
  const tag =
    peak !== null && peak.index === i
      ? (i + 0.5) / count > 0.5
        ? html`<text class="pk" x="0" dx="-6" y="${pc(y)}" dy="12" text-anchor="end">${peak.text}</text>`
        : html`<text class="pk" x="100%" dx="6" y="${pc(y)}" dy="12">${peak.text}</text>`
      : null;
  // The unfinished bar runs past the plot's foot, so its outline has no bottom edge.
  const height = cls === " t" ? "100%" : pc(100 - y);
  return html`<span class="hz-c${cls}${tag === null ? "" : " has-pk"}" data-i="${String(i)}"><svg class="hz-b" aria-hidden="true" focusable="false"><rect x="0" y="${pc(y)}" width="100%" height="${height}" rx="2" fill="url(#hz-fill)"/>${tag}</svg></span>`;
}

/** The band's figure and chart, and the chart's figures as a table for the page under the band. */
export function renderBand(input: BandInput): {
  readonly band: SafeHtml;
  readonly table: SafeHtml;
} {
  const after = input.after ?? [];
  const all = [...input.bars, ...(input.today === null ? [] : [input.today]), ...after];
  const todayAt = input.today === null ? -1 : input.bars.length;
  const values = all.map((b) => b.value ?? 0);
  const top = Math.max(0, ...values, input.usual?.value ?? 0);
  const count = all.length;
  const tableId = `band-figures-${input.id}`;
  const columns = all.map((bar, i) =>
    column(bar, i, top, input.peak, i === todayAt ? " t" : "", count),
  );
  const usualY = input.usual === null || top === 0 ? null : 100 - (input.usual.value / top) * 100;
  const narrow = new Set(tickIndices(input.bars.length, 3));
  const wide = new Set(tickIndices(input.bars.length, 5));
  const ticks = all.map((bar, i) => {
    const tick = html`<time datetime="${isoOf(bar.key)}">${bar.tick}</time>`;
    const today = i === todayAt;
    if (today) return html`<span class="on">${tick}</span>`;
    if (narrow.has(i) && wide.has(i)) return html`<span>${tick}</span>`;
    if (narrow.has(i)) return html`<span class="narrow">${tick}</span>`;
    if (wide.has(i)) return html`<span class="wide">${tick}</span>`;
    return html`<span></span>`;
  });
  const measures =
    input.measures.length === 0
      ? null
      : html`<nav class="mt" aria-label="Measure">${input.measures.map((m) => html`<a href="${m.href}"${m.current ? html` aria-current="true"` : null}>${m.label}</a>`)}</nav>
`;
  const band = html`<section class="band figure" id="figure" tabindex="-1" aria-label="${input.title}" data-band="${input.id}">
<div class="hero">
${measures}<p class="hf">${input.figure}</p>
<p class="hs" aria-live="polite">${input.line}</p>
</div>
<div class="hz${count > DENSE ? " dense" : ""}" role="img" aria-label="${input.title}. The figures follow as a table." data-figures="${tableId}">
${
  input.usual === null
    ? null
    : html`<p class="hz-usual" aria-hidden="true"><span class="dash">--</span> usual ${input.usual.noun} ${formatNumber(Math.round(input.usual.value))}</p>
`
}<svg class="hz-defs" width="0" height="0" aria-hidden="true" focusable="false"><linearGradient id="hz-fill" x1="0" y1="0" x2="0" y2="1"><stop class="hz-top" offset="0"/><stop class="hz-foot" offset="1"/></linearGradient></svg>
<div class="hz-plot">
${columns}${
  usualY === null
    ? null
    : html`<svg class="hz-line" aria-hidden="true" focusable="false"><line x1="0" x2="100%" y1="${pc(usualY)}" y2="${pc(usualY)}"/></svg>`
}
</div>
</div>
</section>
<div class="hz-ax" aria-hidden="true">${ticks}</div>
`;
  const rows = all.map((bar, i) => {
    const change =
      bar.change === null
        ? html`<span class="chg chg-word">no change</span>`
        : bandChange(bar.change, input.fallIsBetter === true);
    return html`<tr data-i="${String(i)}" data-figure="${bar.figure}" data-against="${bar.change === null ? "" : bar.against}"><th scope="row"><time datetime="${isoOf(bar.key)}">${bar.date}</time></th><td data-label="${input.measure}">${bar.figure}</td><td data-label="Usual">${bar.usual === null ? "none" : formatNumber(Math.round(bar.usual))}</td><td data-label="Change on usual">${change}</td></tr>
`;
  });
  const table = html`<div class="band-figures" id="${tableId}">
<div class="tablebox">
<table>
<caption>${input.title}</caption>
<thead><tr><th scope="col">${input.period}</th><th scope="col">${input.measure}</th><th scope="col">Usual</th><th scope="col">Change on usual</th></tr></thead>
<tbody>
${rows}</tbody>
</table>
</div>
</div>
`;
  return { band, table };
}
