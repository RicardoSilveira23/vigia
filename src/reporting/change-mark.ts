// Plain functions: no I/O. The one part that draws a change (R148, R149): an arrow, a sign and a
// whole percentage, in the colour of whether it is better or worse. Colours live in the style
// sheet's classes, which read the tokens.
import { html, type SafeHtml } from "./escape";
import { type ChangeValue, INCOMPLETE_MARK, markChange } from "./series";
import { plain } from "./terms";

/** A change smaller than this, on the unrounded value, is "no change": an arrow → and `muted`. */
export const FLAT_BELOW = 2;

/** R263: a row's change takes the positive or negative colour only when it is further than this many percentage points from its site's change. */
export const DIFFERS_BY = 5;

/** R263: whether a row's change differs from its site's change by more than {@link DIFFERS_BY} points. */
export function differsFromSite(pct: number, sitePct: number): boolean {
  return Math.abs(pct - sitePct) > DIFFERS_BY;
}

export interface ChangeOptions {
  /** True for the measures a fall improves: loading speed, responsiveness, layout shift, the not-found and server-error shares. */
  readonly fallIsBetter?: boolean;
  /** R263: the site's own change, for a list row: the colour is kept only for a change that differs from it by more than 5 points. */
  readonly siteChange?: number;
  /** R41: the change rests on a sampled day, or leaves a due day out. */
  readonly estimate?: boolean;
  readonly partial?: boolean;
  /** The figure beside this change already carries the incomplete mark: the change keeps the word for readers of text only. */
  readonly figurePartial?: boolean;
  /** A last touch on the text of a percentage, for the running bucket's "so far". */
  readonly decorate?: (text: string) => string;
}

/** The arrow, class and text of a percentage; the arrow is text, never an image. */
export function changeParts(
  pct: number,
  fallIsBetter = false,
  siteChange?: number,
): { readonly arrow: string; readonly cls: string; readonly text: string } {
  const whole = Math.round(Math.abs(pct));
  const text = whole === 0 ? "0%" : `${pct > 0 ? "+" : "-"}${whole}%`;
  if (Math.abs(pct) < FLAT_BELOW) return { arrow: "→", cls: "chg-flat", text };
  // R263: the arrow and sign stay; the colour goes when the change is the site's own.
  if (siteChange !== undefined && !differsFromSite(pct, siteChange)) {
    return { arrow: pct > 0 ? "↗" : "↘", cls: "chg-flat", text };
  }
  // R263: against its site, the colour says whether the row did better or worse than the site.
  const ahead = siteChange === undefined ? pct : pct - siteChange;
  const better = fallIsBetter ? ahead < 0 : ahead > 0;
  return { arrow: pct > 0 ? "↗" : "↘", cls: better ? "chg-pos" : "chg-neg", text };
}

/**
 * A number is a percentage; a string is the words that stand in place of one ("no earlier data",
 * "not listed", ...), shown as they are in `muted`.
 */
export function renderChange(value: ChangeValue, options: ChangeOptions = {}): SafeHtml {
  if (typeof value === "string") return html`<span class="chg chg-word">${value}</span>`;
  const { arrow, cls, text } = changeParts(value, options.fallIsBetter, options.siteChange);
  const partial = options.partial === true;
  const hidePartial = partial && options.figurePartial === true;
  // The estimate stays words and the incomplete mark is the icon; "so far" goes in with the estimate's words.
  const words = markChange(text, options.estimate === true, false);
  const said = options.decorate === undefined ? words : options.decorate(words);
  const mark = partial && !hidePartial ? INCOMPLETE_MARK : null;
  const spoken = hidePartial
    ? html`<span class="visually-hidden"> (${plain("incomplete")})</span>`
    : null;
  return html`<span class="chg ${cls}">${arrow} ${said}${mark}${spoken}</span>`;
}
