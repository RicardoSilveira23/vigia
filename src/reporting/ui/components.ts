// Pieces every screen shares: the section heading and the card row. Text in, escaped HTML out.
import type { RangeLength } from "../dates";
import type { Series } from "../queries/series";
import { chartShapes } from "./chart";
import { formatChange, formatNumber } from "./format";
import { type Html, html } from "./html";
import { icon } from "./icons";

/** The heading above a list or panel ("Pages", "Referrers"). */
export function sectionHeading(text: string, id?: string): Html {
  return html`<h2 class="sec-h"${id === undefined ? "" : html` id="${id}"`}>${text}</h2>`;
}

export interface CardRow {
  /** Where the row leads; null for a row that names no one screen (Other), drawn alike but inert. */
  readonly href: string | null;
  /** The row's name: a host or a path. */
  readonly name: string;
  /** A second line under the name ("Most new visits", a page title). */
  readonly note?: string;
  /** The note in the warning colour (a stopped site). */
  readonly warn?: boolean;
  /** The visits; null leaves the figure out (a site waiting for its first hit). */
  readonly value: number | null;
  /** The change in whole percent; null shows none (R42). */
  readonly change: number | null;
  /** Edged in brass: the row that rose most (R57). */
  readonly hot?: boolean;
  /** A small plot drawn by the chart, shown on wide screens only. */
  readonly plot?: Html;
}

function changeClass(change: number | null): string {
  if (change === null) return "c";
  return change > 0 ? "c up" : change < 0 ? "c down" : "c flat";
}

/** One row card: name (and note), plot, figure, change. A link to the row's screen. */
export function cardRow(row: CardRow): Html {
  const cls = row.hot === true ? "card row hot" : "card row";
  const note =
    row.note === undefined
      ? ""
      : html`<small${row.warn === true ? html` class="warn"` : ""}>${row.note}</small>`;
  const open =
    row.href === null ? html`<div class="${cls}">` : html`<a class="${cls}" href="${row.href}">`;
  return html`${open}<span class="nm"><strong>${row.name}</strong>${note}</span><span class="plot">${row.plot ?? ""}</span><span class="v">${row.value === null ? "" : formatNumber(row.value)}</span><span class="${changeClass(row.change)}">${formatChange(row.change)}</span>${row.href === null ? html`</div>` : html`</a>`}`;
}

/** The one line a site pastes into its pages (R49): count.js from the ingest origin. */
export function snippetLine(ingestOrigin: string): string {
  return `<script defer src="${ingestOrigin}/count.js"></script>`;
}

/**
 * The snippet in a code box that scrolls sideways, with Copy. The script copies the code box's
 * text and swaps the label; without script the line can still be selected and copied.
 */
export function snippetBox(ingestOrigin: string): Html {
  return html`<div class="snip"><code>${snippetLine(ingestOrigin)}</code><button type="button" data-copy><span class="cp-idle">${icon("copy", "i-xs")}Copy</span><span class="cp-done">${icon("check", "i-xs")}Copied</span></button></div><p class="sr" role="status" data-copy-status></p>`;
}

export interface ChangeLineOptions {
  /** With nothing to compare, say why ("No visits in the period before") instead of nothing. */
  readonly why?: boolean;
}

/**
 * The line under a total: "+5% · 1,620 more visits" (R42). Nothing when the range before holds no
 * counted day, or with `why` the reason; the colour and arrow follow the whole percent, the words
 * the visits themselves.
 */
export function changeLine(series: Series, options: ChangeLineOptions = {}): Html {
  const { visits, previousVisits, visitsChange } = series;
  if (visits === null || previousVisits === null || visitsChange === null) {
    if (options.why !== true) return html``;
    return html`<p class="chg">${visits ? "No visits in the period before" : "No visits in this period"}</p>`;
  }
  const diff = visits - previousVisits;
  const [cls, name] =
    visitsChange > 0
      ? (["up", "rise"] as const)
      : visitsChange < 0
        ? (["down", "fall"] as const)
        : (["flat", "flat"] as const);
  const words =
    diff === 0
      ? "as many visits as before"
      : `${formatNumber(Math.abs(diff))} ${diff > 0 ? "more" : "fewer"} visit${Math.abs(diff) === 1 ? "" : "s"}`;
  return html`<p class="chg"><b class="${cls}">${icon(name)}${formatChange(visitsChange)}</b> · ${words}</p>`;
}

/**
 * The small plot in a row card on wide screens: one bar per day (month), the busiest darker, the
 * running one fainter. Geometry in percent of the plot box, like the chart; nothing for no bars.
 */
export function rowPlot(series: Series, length: RangeLength): Html {
  const shapes = chartShapes(series.bars, series.busiest, length);
  const rects = shapes.map((s) => {
    if (s.height === null || s.height === 0) return "";
    const cls = s.busiest ? "pk" : s.soFar ? "run" : "";
    return html`<rect${cls === "" ? "" : html` class="${cls}"`} x="${s.x}%" y="${Math.round((100 - s.height) * 1000) / 1000}%" width="${s.width}%" height="${s.height}%"/>`;
  });
  return html`<svg class="mini" aria-hidden="true" focusable="false">${rects}</svg>`;
}
