// What lists are made of: a row with its bar, a band of parts with its legend, and the button that opens
// the rest of a list in place without script (R506). Text in, escaped HTML out.
import { formatNumber, rowFigure } from "./format";
import { type Html, html } from "./html";
import { icon } from "./icons";
import { share, type TwoParts } from "./words";

/** Rows a list shows before "Show more"; app.css hides the rest with :nth-child(n + 7). */
export const SHOWN_ROWS = 6;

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

/**
 * The control that opens a list in place: a checkbox inside its label, so focusing it never
 * scrolls; app.css hides the rows past the sixth while it is unchecked. Nothing when all show, or
 * when only one would be hidden: the control takes the room of that row.
 */
export function moreToggle(id: string, total: number): Html {
  if (total <= SHOWN_ROWS + 1) return html``;
  return html`<label class="more"><input class="more-t sr" type="checkbox" id="${id}"><span class="m-shut">Show more (${formatNumber(total - SHOWN_ROWS)})${icon("down", "i-xs")}</span><span class="m-open">Show fewer${icon("up", "i-xs")}</span></label>`;
}

/** Rows a list shows before its button, unless its screen says otherwise (R541c). */
export const FIRST_ROWS = 8;

export interface OpenList {
  /** The list's stable name on its screen. */
  readonly id: string;
  /** How many rows show at first: one number, or one under 1,000 px of width and one from there on. */
  readonly first?: number | { readonly narrow: number; readonly wide: number };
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
  rows: readonly Html[],
  { id, first = FIRST_ROWS, words = (left) => `Show ${left} more` }: OpenList,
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
    return html`${before}<li>${row}</li>`;
  });
  return html`<ul class="list">${items}</ul>`;
}

/** Words that show a figure shortened, and are spoken with it in full (R517). */
export const spoken = (shown: string, full: string): Html =>
  shown === full
    ? html`${shown}`
    : html`<span aria-hidden="true">${shown}</span><span class="sr">${full}</span>`;

/** How much of a whole a part is, in percent with two decimals: the width of a bar. */
const percent = (part: number, whole: number) =>
  whole > 0 ? Math.min(100, Math.round((part / whole) * 10_000) / 100) : 0;

export interface BarRow {
  /** Where the row leads; null for one that names no screen (Other). */
  readonly href: string | null;
  /** Before the name: a flag, a site's letter. */
  readonly lead?: Html;
  readonly name: string;
  /** What changed, as shown and as spoken (`rowWords`); left out where a list compares nothing. */
  readonly change?: { readonly shown: TwoParts; readonly full: TwoParts };
  readonly visits: number;
  /** The visits its share and its bar are measured against (R515). */
  readonly whole: number;
}

/** A row with its name, change, visits and share over a bar as long as the share. */
export function barRow({ href, lead, name, change, visits, whole }: BarRow): Html {
  const words = (part: keyof TwoParts) => {
    const shown = change?.shown[part] ?? "";
    return shown === ""
      ? ""
      : html` <span class="change">${spoken(shown, change?.full[part] ?? shown)}</span>`;
  };
  const inside = html`${lead}<span class="src-text"><span class="src-line"><span class="src-who"><span class="src-name"><b class="nm">${name}</b>${words("moved")}</span>${words("added")}</span> <span class="count">${spoken(rowFigure(visits), formatNumber(visits))}</span> <span class="part">${share(visits, whole)}</span></span><span class="track"><svg width="${percent(visits, whole)}%" aria-hidden="true"/></span></span>`;
  return href === null
    ? html`<div class="src">${inside}</div>`
    : html`<a class="src" href="${href}">${inside}</a>`;
}

export interface BandPart {
  readonly name: string;
  readonly visits: number;
}

/** Parts of a whole side by side, in the order given, each named under them with its share (R541). */
export function band(title: string, parts: readonly BandPart[]): Html {
  const whole = parts.reduce((sum, { visits }) => sum + visits, 0);
  return html`<div class="band-of"><h3>${title}</h3><div class="band" aria-hidden="true">${parts.map(({ visits }) => html`<svg width="${percent(visits, whole)}%"/>`)}</div><ul class="legend">${parts.map(({ name, visits }) => html`<li>${name} <b>${share(visits, whole)}</b></li>`)}</ul></div>`;
}
