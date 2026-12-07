// Plain functions: no I/O. The marks of the three states (R74): a dot in the state's colour with its
// word, which is visible, visually hidden or the dot's name and tooltip.
import { html, type SafeHtml } from "./escape";

export type State = "good" | "warn" | "bad";

/** Every state is the same small dot in its colour; the word goes with it, seen, hidden or as its name and tooltip. */
const DOT = html`<circle cx="4" cy="4" r="4" />`;

/** The dot in the state's colour, followed by its word, visible or visually hidden. */
export function renderStateMark(state: State, word: string | SafeHtml, visible = true): SafeHtml {
  return html`<svg class="state ${state}" viewBox="0 0 8 8" width="8" height="8" aria-hidden="true" focusable="false">${DOT}</svg>${
    visible ? word : html`<span class="visually-hidden">${word}</span>`
  }`;
}

/** R150: the dot alone, in the state's colour; its accessible name and its tooltip are the state's word. */
export function renderStateShape(state: State, word: string): SafeHtml {
  return html`<svg class="state ${state}" role="img" aria-label="${word}" viewBox="0 0 8 8" width="8" height="8" focusable="false"><title>${word}</title>${DOT}</svg>`;
}

/** R150: a rated check reads as its word and its shape; one with no rating has no shape and is muted. */
export function renderState(rating: State | "none", word: string): SafeHtml {
  return rating === "none"
    ? html`<span class="state-none">${word}</span>`
    : renderStateMark(rating, word);
}

/** The status classes of a chart that carry a state: their legend entry gets the mark in place of a dot. */
const STATUS_CLASS_STATE: ReadonlyMap<string, State> = new Map<string, State>([
  ["c2xx", "good"],
  ["c4xx", "warn"],
  ["c5xx", "bad"],
]);

export function stateOfClass(cls: string): State | undefined {
  return STATUS_CLASS_STATE.get(cls);
}
