// The one card part: every card with a title on every page is built by `card`, and every card
// is styled by the one `.card` rule of the style sheet (the look doc, Parts > Card).

import { html, type SafeHtml } from "./escape";
import { formatNumber, INCOMPLETE_MARK, NO_DATA } from "./series";
import { plain } from "./terms";

type Text = string | SafeHtml;

/**
 * The head of a card: the title at 16/600 with its unit inline after it, and any context or link
 * on the right. The aside is a `p`, so a phone hides it (R243) unless it holds the All link.
 */
export function cardHead(
  title: Text,
  unit?: Text | null,
  aside?: Text | null,
  options: { readonly asideCls?: string | undefined; readonly live?: boolean | undefined } = {},
): SafeHtml {
  const unitPart =
    unit === undefined || unit === null ? null : html` <span class="unit">${unit}</span>`;
  const asidePart =
    aside === undefined || aside === null
      ? null
      : html`<p class="aside${options.asideCls === undefined ? "" : ` ${options.asideCls}`}"${options.live === true ? html` aria-live="polite"` : null}>${aside}</p>`;
  return html`<div class="card-head"><h2>${title}${unitPart}</h2>${asidePart}</div>
`;
}

/**
 * A card with a title: `<section class="card ...">`, its head, then the body. `endsWithRows` is
 * for a card whose body ends in a list of rows, which run to the bottom edge (`rows-end`).
 */
export function card(input: {
  readonly id?: string | null;
  readonly cls?: string;
  readonly title: Text;
  readonly unit?: Text | null;
  readonly aside?: Text | null;
  readonly asideCls?: string;
  readonly live?: boolean;
  readonly body: SafeHtml | null;
  readonly endsWithRows?: boolean;
}): SafeHtml {
  const classes = ["card", input.cls, input.endsWithRows === true ? "rows-end" : null]
    .filter((c) => c !== undefined && c !== null && c !== "")
    .join(" ");
  const id = input.id === undefined || input.id === null ? null : html` id="${input.id}"`;
  return html`<section${id} class="${classes}">
${cardHead(input.title, input.unit, input.aside, { asideCls: input.asideCls, live: input.live })}${input.body}</section>
`;
}

/**
 * The one figure of a list row: its cell (`c-visits`, `c-views` or `hl-num`, which the style sheet sets
 * at 14/600, right-aligned), the number whole in `num`, its estimate and incomplete marks after it
 * (R41), and the figure's name for screen readers. A missing value reads `word` (no data by default),
 * with no marks.
 */
export function rowFigure(input: {
  readonly cls: "c-visits" | "c-views" | "hl-num";
  readonly value: number | null;
  readonly label?: string;
  readonly estimate?: boolean;
  readonly partial?: boolean;
  readonly word?: string;
}): SafeHtml {
  const name =
    input.label === undefined ? null : html`<span class="visually-hidden">${input.label}: </span>`;
  if (input.value === null) {
    return html`<span class="${input.cls}">${name}<span class="num">${input.word ?? NO_DATA}</span></span>`;
  }
  const estimate = input.estimate === true;
  const text = `${estimate ? "~" : ""}${formatNumber(input.value)}`;
  const marks = estimate ? html` <span class="marks">(${plain("estimate")})</span>` : null;
  return html`<span class="${input.cls}">${name}<span class="num">${text}</span>${marks}${input.partial === true ? INCOMPLETE_MARK : null}</span>`;
}

/** The width class of a share bar: the figure's share of the largest figure of its list, in steps of 5%. */
export function widthClass(figure: number | null, largest: number): string {
  const pct = figure === null || largest <= 0 ? 0 : Math.min(100, (figure / largest) * 100);
  return `pw${Math.round(pct / 5) * 5}`;
}
