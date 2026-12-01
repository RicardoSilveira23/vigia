// Plain functions: no I/O. The marks of the three states, never by colour alone (R74): a shape on
// a 10 px grid, followed by its word, which is visible or visually hidden.
import { html, type SafeHtml } from "./escape";

export type State = "good" | "warn" | "bad";

const SHAPES: Readonly<Record<State, SafeHtml>> = {
  good: html`<circle cx="5" cy="5" r="4.5" />`,
  warn: html`<path d="M5 .5 9.5 9.5h-9z" />`,
  bad: html`<rect x=".5" y=".5" width="9" height="9" />`,
};

/** A circle for good, a triangle for warning, a square for bad; the shape is drawn in the state's colour. */
export function renderStateMark(state: State, word: string | SafeHtml, visible = true): SafeHtml {
  return html`<svg class="state ${state}" viewBox="0 0 10 10" width="10" height="10" aria-hidden="true" focusable="false">${SHAPES[state]}</svg>${
    visible ? word : html`<span class="visually-hidden">${word}</span>`
  }`;
}

/** R150: the shape alone, drawn in the state's colour; its accessible name is the state's word. */
export function renderStateShape(state: State, word: string): SafeHtml {
  return html`<svg class="state ${state}" role="img" aria-label="${word}" viewBox="0 0 10 10" width="10" height="10" focusable="false">${SHAPES[state]}</svg>`;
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
