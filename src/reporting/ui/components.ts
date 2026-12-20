// Pieces every screen shares: the section heading and the card row. Text in, escaped HTML out.
import { formatChange, formatNumber } from "./format";
import { type Html, html } from "./html";
import { icon } from "./icons";

/** The heading above a list or panel ("Pages", "Referrers"). */
export function sectionHeading(text: string, id?: string): Html {
  return html`<h2 class="sec-h"${id === undefined ? "" : html` id="${id}"`}>${text}</h2>`;
}

export interface CardRow {
  readonly href: string;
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
  return html`<a class="${cls}" href="${row.href}"><span class="nm"><strong>${row.name}</strong>${note}</span><span class="plot">${row.plot ?? ""}</span><span class="v">${row.value === null ? "" : formatNumber(row.value)}</span><span class="${changeClass(row.change)}">${formatChange(row.change)}</span></a>`;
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
