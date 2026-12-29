// Pieces every screen shares: the section heading and the card row. Text in, escaped HTML out.
import { type Range, type RangeLength, rangeBefore } from "../dates";
import type { Series } from "../queries/series";
import { chartShapes, dayName, rangeLabel } from "./chart";
import { formatChange, formatNumber } from "./format";
import { type Html, html } from "./html";
import { icon } from "./icons";
import { changeOf, changeTone, changeWords, screenChangeWords } from "./words";

/** The heading above a list or panel ("Pages", "Referrers"), with a quiet note beside it if any. */
export function sectionHeading(text: string, id?: string, note?: string): Html {
  const beside = note === undefined ? "" : html` <span class="since">${note}</span>`;
  return html`<h2 class="sec-h"${id === undefined ? "" : html` id="${id}"`}>${text}${beside}</h2>`;
}

/** The class a list and its heading carry when no row has a change: no room is kept for one (R484). */
export function flush(rows: readonly { readonly change: number | null }[]): string {
  return rows.some((row) => row.change !== null) ? "" : " flush";
}

/** The heading above a list of sites or pages, with the name of its column of figures (R483). */
export function listHeading(
  text: string,
  rows: readonly { readonly change: number | null }[],
  id?: string,
  note?: string,
): Html {
  return html`<div class="list-h${flush(rows)}">${sectionHeading(text, id, note)}<span>Visits</span></div>`;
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

/**
 * The line under a total: "+5% · 1,620 more visits", both from the compared spans (R403b); the
 * colour and arrow follow the whole percent, the words the visits themselves. With no change to
 * show it says what the total counts, and since when if counting began after the first day drawn
 * (R481).
 */
export function changeLine(series: Series, range: Range, today: string): Html {
  const { visits, comparedVisits, previousVisits, visitsChange, since } = series;
  if (comparedVisits === null || previousVisits === null || visitsChange === null) {
    const inside = since !== null && since > range.from && since <= range.to;
    return html`<p class="chg">${visits === 1 ? "visit" : "visits"}${inside ? ` since ${dayName(since, today)}` : ""}</p>`;
  }
  const diff = comparedVisits - previousVisits;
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

const SPANS: Readonly<Record<RangeLength, string>> = {
  "7d": "7 days",
  "30d": "30 days",
  "12m": "year",
};

/**
 * What changed, under the figure of a screen whose graph can show the days before: "6 more than the
 * 30 days before" (R510). Its last words are the button that shows them (R526): the script puts it
 * in the place of the plain words, so that it is not there without one. Without a change it says why
 * there is none (R512).
 */
export function comparedLine(series: Series, range: Range, today: string): Html {
  const change = changeOf(series);
  if (change === null) return html`<p class="say">${screenChangeWords(series, range, today)}</p>`;
  const before = `the ${SPANS[range.length]} before`;
  const dates = rangeLabel(rangeBefore(range, today), today);
  const tone = changeTone(change);
  return html`<p class="say"><b${tone === null ? "" : html` class="${tone}"`}>${changeWords(change.diff)}</b> ${change.diff === 0 ? "as" : "than"} <span>${before}</span><button type="button" class="before" data-compare hidden aria-pressed="false" aria-label="Show ${before} on the graph, ${dates}"><span class="words">${before}</span><span class="dates">${dates}${icon("close")}</span></button></p>`;
}

/**
 * The small plot in a row card on wide screens: one bar per day (month), the busiest darker, the
 * running one fainter. One path for each of the three, not one shape a bar: a long list of pages
 * would otherwise be mostly bars, which a phone builds and never shows. Its box is 100 by 100,
 * stretched over the plot; nothing for no bars.
 */
export function rowPlot(series: Series, length: RangeLength): Html {
  const shapes = chartShapes(series.bars, series.busiest, length);
  const drawn = { "": "", pk: "", run: "" };
  const short = (n: number) => Math.round(n * 100) / 100;
  for (const s of shapes) {
    if (s.height === null || s.height === 0) continue;
    drawn[s.busiest ? "pk" : s.soFar ? "run" : ""] +=
      `M${short(s.x)} 100V${short(100 - s.height)}h${short(s.width)}V100z`;
  }
  const paths = Object.entries(drawn).map(([cls, d]) =>
    d === "" ? "" : html`<path${cls === "" ? "" : html` class="${cls}"`} d="${d}"/>`,
  );
  return html`<svg class="mini" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true" focusable="false">${paths}</svg>`;
}
