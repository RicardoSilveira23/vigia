// The lists of a site's and of a page's screen (R64, R413): what each is called, its rows with their
// share bars, and how it opens in place without script (R46). Text in, escaped HTML out.
import { type ListDimension, OTHER, type Row } from "../queries";
import { sectionHeading } from "./components";
import { formatNumber } from "./format";
import { type Html, html } from "./html";
import { icon } from "./icons";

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

/** Share bars measure each row against the largest one that is not Other. */
function shares(rows: readonly Row[]): number[] {
  const top = Math.max(1, ...rows.filter((r) => r.name !== OTHER).map((r) => r.visits));
  return rows.map((r) => Math.min(100, Math.round((r.visits / top) * 1000) / 10));
}

/** What a screen adds to its lists. */
export interface PanelOptions<D extends ListDimension = ListDimension> {
  /** Said beside each heading. */
  readonly note?: string | undefined;
  /** Where a row leads (R415); null, or no function, for a row that is plain text. */
  readonly hrefOf?: (dimension: D, name: string) => string | null;
}

/**
 * One list of a site's or a page's screen: a card with its heading, rows and share bars. A folded
 * one is a row on the phone, its heading with the entry that leads, and opens in place with a
 * checkbox over that row; on wide screens it is a card like the others.
 */
export function panel<D extends ListDimension>(
  dimension: D,
  rows: readonly Row[],
  folded = false,
  { note, hrefOf }: PanelOptions<D> = {},
): Html {
  const id = `sec-${dimension}`;
  const heading = sectionHeading(TITLES[dimension], id, note);
  const widths = shares(rows);
  const nameOf = (row: Row) => (dimension === "country" ? countryName(row.name) : row.name);
  const items = rows.map((row, i) => {
    const name = nameOf(row);
    const href = hrefOf?.(dimension, row.name) ?? null;
    const label =
      href === null
        ? html`<span class="nm">${name}</span>`
        : html`<a class="nm go" href="${href}">${name}</a>`;
    return html`<li class="brow">${label}<span class="v">${formatNumber(row.visits)}</span><svg class="sh" aria-hidden="true" focusable="false"><rect class="sh-fill" width="${widths[i] ?? 0}%" height="100%"/></svg></li>`;
  });
  const more = moreToggle(`more-${dimension}`, rows.length);
  const first = rows[0];
  if (folded && first !== undefined) {
    const head = html`<div class="fold-h"><input class="fold-t" type="checkbox" id="fold-${dimension}" aria-labelledby="${id}"><span class="fold-n">${heading}<small>${nameOf(first)} leads</small></span><span class="v">${formatNumber(first.visits)}</span>${icon("down", "i-xs")}</div>`;
    return html`<section class="card panel fold" aria-labelledby="${id}">${head}<ul class="rows">${items}</ul>${more}</section>`;
  }
  return html`<section class="card panel" aria-labelledby="${id}">${heading}<ul class="rows">${items}</ul>${more}</section>`;
}

/**
 * The lists that have rows, in the order given; one with nothing in it is left out. The first stays
 * open on the phone; the rest are rows there, in one card, that open in place.
 */
export function panels<D extends ListDimension>(
  dimensions: readonly D[],
  lists: { readonly [K in D]: readonly Row[] },
  options: PanelOptions<D> = {},
): Html {
  const [lead, ...rest] = dimensions.filter((d) => lists[d].length > 0);
  if (lead === undefined) return html``;
  const folds =
    rest.length === 0
      ? ""
      : html`<div class="folds">${rest.map((d) => panel(d, lists[d], true, options))}</div>`;
  return html`<div class="panels">${panel(lead, lists[lead], false, options)}${folds}</div>`;
}
