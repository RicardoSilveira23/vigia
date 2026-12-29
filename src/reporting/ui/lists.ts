// The lists of where visits come from and what they came with (R64, R413): what each is called, its rows with their
// share bars, and how it opens in place without script (R46). Text in, escaped HTML out.
import { type ListDimension, OTHER, type Row } from "../queries";
import { formatNumber } from "./format";
import { type Html, html } from "./html";
import { icon } from "./icons";
import { section } from "./shell";

/** Rows a list shows before "Show more"; app.css hides the rest with :nth-child(n + 7). */
export const SHOWN_ROWS = 6;

const TITLES: Readonly<Record<ListDimension, string>> = {
  referrer: "Referrers",
  campaign: "Campaigns",
  country: "Countries",
  size: "Screen sizes",
  browser: "Browsers",
  system: "Systems",
};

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

/** Share bars measure each row against the largest one that is not Other. */
function shares(rows: readonly Row[]): number[] {
  const top = Math.max(1, ...rows.filter((r) => r.name !== OTHER).map((r) => r.visits));
  return rows.map((r) => Math.min(100, Math.round((r.visits / top) * 1000) / 10));
}

/** What a screen adds to its lists. */
export interface ListOptions<D extends ListDimension = ListDimension> {
  /** Said beside each heading. */
  readonly note?: string | undefined;
  /** Where a row leads (R415); null, or no function, for a row that is plain text. */
  readonly hrefOf?: (dimension: D, name: string) => string | null;
}

/** One list of a screen: a section with its heading, rows and share bars. */
export function list<D extends ListDimension>(
  dimension: D,
  rows: readonly Row[],
  { note, hrefOf }: ListOptions<D> = {},
): Html {
  const widths = shares(rows);
  const items = rows.map((row, i) => {
    const name = dimension === "country" ? countryName(row.name) : row.name;
    const href = hrefOf?.(dimension, row.name) ?? null;
    const label =
      href === null
        ? html`<span class="nm">${name}</span>`
        : html`<a class="nm go" href="${href}">${name}</a>`;
    return html`<li class="brow">${label}<span class="v">${formatNumber(row.visits)}</span><svg class="sh" aria-hidden="true" focusable="false"><rect class="sh-fill" width="${widths[i] ?? 0}%" height="100%"/></svg></li>`;
  });
  return section({
    part: dimension,
    head: { title: TITLES[dimension], note },
    body: html`<ul class="rows">${items}</ul>${moreToggle(`more-${dimension}`, rows.length)}`,
  });
}

/** The lists that have rows, in the order given; one with nothing in it is left out. */
export function lists<D extends ListDimension>(
  dimensions: readonly D[],
  rows: { readonly [K in D]: readonly Row[] },
  options: ListOptions<D> = {},
): Html[] {
  return dimensions.filter((d) => rows[d].length > 0).map((d) => list(d, rows[d], options));
}
