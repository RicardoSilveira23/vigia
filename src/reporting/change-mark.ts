// Plain functions: no I/O. The one part that draws a change (R148, R149): an arrow, a sign and a
// whole percentage, in the colour of whether it is better or worse. Colours live in the style
// sheet's classes, which read the tokens.
import { html, type SafeHtml } from "./escape";
import { type ChangeValue, INCOMPLETE_MARK, markChange } from "./series";
import { plain } from "./terms";

/** A change smaller than this, on the unrounded value, is "no change": an arrow → and `muted`. */
export const FLAT_BELOW = 2;

export interface ChangeOptions {
  /** True for the measures a fall improves: loading speed, responsiveness, layout shift, the not-found and server-error shares. */
  readonly fallIsBetter?: boolean;
  /** For a measure neither a rise nor a fall makes better or worse (data served): the arrow and sign stay, uncoloured. */
  readonly neutral?: boolean;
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
  neutral = false,
): { readonly arrow: string; readonly cls: string; readonly text: string } {
  const whole = Math.round(Math.abs(pct));
  const text = whole === 0 ? "0%" : `${pct > 0 ? "+" : "-"}${whole}%`;
  if (Math.abs(pct) < FLAT_BELOW) return { arrow: "→", cls: "chg-flat", text };
  if (neutral) return { arrow: pct > 0 ? "↗" : "↘", cls: "chg-flat", text };
  // R263: the colour follows the change's own sign, in every list as in the totals.
  const better = fallIsBetter ? pct < 0 : pct > 0;
  return { arrow: pct > 0 ? "↗" : "↘", cls: better ? "chg-pos" : "chg-neg", text };
}

/**
 * A number is a percentage; a string is the words that stand in place of one ("no earlier figures",
 * "not listed", ...), shown as they are in `muted`.
 */
export function renderChange(value: ChangeValue, options: ChangeOptions = {}): SafeHtml {
  if (typeof value === "string") return html`<span class="chg chg-word">${value}</span>`;
  const { arrow, cls, text } = changeParts(value, options.fallIsBetter, options.neutral);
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
