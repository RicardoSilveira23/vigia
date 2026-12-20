// Pieces every screen shares: the section heading and the card row. Text in, escaped HTML out.
import { formatChange, formatNumber } from "./format";
import { type Html, html } from "./html";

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
