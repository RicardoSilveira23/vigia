// What lists are made of: a row with its bar, a band of parts with its legend, and the button that opens
// the rest of a list in place without script (R506). Text in, escaped HTML out.
import { type BarVisits, packBars } from "../queries/series";
import { percentOf } from "./figures";
import { formatNumber, rowFigure } from "./format";
import { type Html, html } from "./html";
import { icon } from "./icons";
import { share } from "./words";

const REGIONS = new Intl.DisplayNames(["en"], { type: "region", fallback: "code" });

/** A country's name from its two-letter code; anything else as it is. */
export function countryName(code: string): string {
  if (!/^[A-Z]{2}$/.test(code)) return code;
  try {
    return REGIONS.of(code) ?? code;
  } catch {
    return code;
  }
}

/** Rows a list shows before its button, unless its screen says otherwise (R541c). */
export const FIRST_ROWS = 8;

/** A row and its stable name in its list: what the script knows it by on another screen (R560). */
export interface NamedRow {
  readonly name: string;
  readonly row: Html;
}

/** A row where it stands in its list. */
export const listItem = ({ name, row }: NamedRow): Html => html`<li data-row="${name}">${row}</li>`;

export interface OpenList {
  /** The list's stable name on its screen. */
  readonly id: string;
  /** How many rows show at first: one number, or one under 1,000 px of width and one from there on. */
  readonly first?: number | { readonly narrow: number; readonly wide: number };
  /** The visits the shares of its rows are parts of, day by day (R537). */
  readonly whole?: BarVisits;
  /** What the button says, from how many rows are left and how many there are. */
  readonly words?: (left: number, all: number) => string;
}

/**
 * A list that shows its first rows, then one button that opens the rest in place (R541c). Where one
 * row is left it stands there, without a button. The button is a `details` between the rows, so it
 * works without script, a refresh leaves it open and the rows it opens come next for the keys; once
 * open it is gone. With two numbers there is one for each width, and app.css shows the right one.
 */
export function openList(
  rows: readonly NamedRow[],
  { id, first = FIRST_ROWS, whole, words = (left) => `Show ${left} more` }: OpenList,
): Html {
  const { narrow, wide } = typeof first === "number" ? { narrow: first, wide: first } : first;
  const button = (at: number, width: "" | " narrow" | " wide") => {
    const left = rows.length - at;
    if (left < 2) return "";
    return html`<li class="rest${width}" id="rest-${id}${width.replace(" ", "-")}"><details><summary>${words(left, rows.length)}${icon("down")}</summary></details></li>`;
  };
  const items = rows.map((row, i) => {
    const before =
      narrow === wide
        ? i === narrow && button(narrow, "")
        : [i === narrow && button(narrow, " narrow"), i === wide && button(wide, " wide")];
    return html`${before}${listItem(row)}`;
  });
  return html`<ul class="list"${wholeOf(whole)}>${items}</ul>`;
}

/** What the shares of a list are parts of on each day, for the script (R531). */
export const wholeOf = (whole?: BarVisits): Html | "" =>
  whole === undefined ? "" : html` data-whole="${packBars(whole)}"`;

/** Words that show a figure shortened, and are spoken with it in full (R517). */
export const spoken = (shown: string, full: string): Html =>
  shown === full
    ? html`${shown}`
    : html`<span aria-hidden="true">${shown}</span><span class="sr">${full}</span>`;

export interface BarRow {
  /** Where the row leads; null for one that names no screen (Other). */
  readonly href: string | null;
  /** Before the name: a flag, a site's letter. */
  readonly lead?: Html;
  readonly name: string;
  /** What changed, as shown and as spoken (`rowWords`); left out where a list compares nothing. */
  readonly change?: { readonly shown: string; readonly full: string };
  readonly visits: number;
  /** The visits its share and its bar are measured against (R515). */
  readonly whole: number;
  /** Its visits on each day, which the script writes in it (R531). */
  readonly days: BarVisits;
}

/** A row with its name, change, visits and share over a bar as long as the share. */
export function barRow({ href, lead, name, change, visits, whole, days }: BarRow): Html {
  const own = html` data-days="${packBars(days)}"`;
  const words = change?.shown
    ? html` <span class="change">${spoken(change.shown, change.full)}</span>`
    : "";
  const inside = html`${lead}<span class="src-text"><span class="src-line"><span class="src-name"><b class="nm">${name}</b>${words}</span> <span class="count">${spoken(rowFigure(visits), formatNumber(visits))}</span> <span class="part">${share(visits, whole)}</span></span><span class="track"><svg width="${percentOf(visits, whole)}%" aria-hidden="true"/></span></span>`;
  return href === null
    ? html`<div class="src"${own}>${inside}</div>`
    : html`<a class="src" href="${href}"${own}>${inside}</a>`;
}

export interface BandPart {
  readonly name: string;
  readonly visits: number;
  readonly days: BarVisits;
}

/**
 * Parts of a whole side by side, in the order given, each named under them with its share (R541). `row`
 * is its stable name on its screen.
 */
export function band(row: string, title: string, parts: readonly BandPart[]): Html {
  const whole = parts.reduce((sum, { visits }) => sum + visits, 0);
  return html`<div class="band-of" data-row="${row}"><h3>${title}</h3><div class="band" aria-hidden="true">${parts.map(({ visits }) => html`<svg width="${percentOf(visits, whole)}%"/>`)}</div><ul class="legend">${parts.map(({ name, visits, days }) => html`<li data-days="${packBars(days)}" data-name="${name}">${name} <b>${share(visits, whole)}</b></li>`)}</ul></div>`;
}
