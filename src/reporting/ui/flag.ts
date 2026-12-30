// A country's round flag, drawn into the page (R519a). The drawings are circle-flags 2.8.3
// (assets/flags/LICENSE), one for each two-letter code, each without its wrapper and its mask: the
// mask's id would repeat on a page with two flags, so the circle is cut by a clip path instead.

import drawings from "../assets/flags/flags.json";
import { type Html, html, trusted } from "./html";

const DRAWINGS: Readonly<Record<string, string>> = drawings;

/**
 * The flag of a two-letter code, upper case as stored. "Unknown" is a question mark and a code
 * without a drawing its two letters; anything else, such as the Other row, is nothing. Hidden from
 * assistive technology: the country's name stands beside it.
 */
export function flag(code: string): Html {
  if (code === "Unknown") return html`<span class="flag no unknown" aria-hidden="true">?</span>`;
  if (!/^[A-Z]{2}$/.test(code)) return html``;
  const drawing = DRAWINGS[code];
  if (drawing === undefined) return html`<span class="flag no" aria-hidden="true">${code}</span>`;
  return html`<span class="flag" aria-hidden="true"><svg viewBox="0 0 512 512" clip-path="circle(50%)" focusable="false">${trusted(drawing)}</svg></span>`;
}
