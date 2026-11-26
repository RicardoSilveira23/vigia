// Plain functions: no I/O. The "What is this?" disclosure of a card (R136, R138) and the round-base
// count of a share (R137). Every explanation is read from the table of terms; a card names the
// terms it shows and this module writes them once each.
import { html, type SafeHtml } from "./escape";
import { TERMS, type TermKey, withTerm } from "./terms";

export const EXPLAIN_SUMMARY = "What is this?";

/**
 * R136: the terms of one card behind a disclosure that is closed as served and opens without
 * script. A term named twice is written once. `notes` are a builder's caveats (a unit, a rounding),
 * which belong here and not under the heading. `scan` is the markup of the card's figures: the
 * marks it really shows are explained too, and no others (R138). The explanations carry
 * `data-explanation`.
 */
export function renderExplain(
  keys: readonly TermKey[],
  options: { readonly notes?: readonly (string | SafeHtml)[]; readonly scan?: string } = {},
): SafeHtml | null {
  const notes = options.notes ?? [];
  const marks = options.scan === undefined ? [] : marksIn(options.scan);
  const unique = [...new Set([...keys, ...marks])];
  if (unique.length === 0 && notes.length === 0) return null;
  return html`<details class="explain">
<summary>${EXPLAIN_SUMMARY}</summary>
<dl data-explanation>
${unique.map((key) => html`<dt>${withTerm(key)}</dt>\n<dd>${TERMS[key].explanation}</dd>\n`)}</dl>
${notes.map((note) => html`<p data-explanation>${note}</p>\n`)}</details>`;
}

/** Elements whose text is a stored or written label, never a figure: they are not read for marks. */
const LABELS: readonly RegExp[] = [
  /<svg[\s\S]*?<\/svg>/g,
  /<th\b[\s\S]*?<\/th>/g,
  /<caption>[\s\S]*?<\/caption>/g,
  /<(title|desc|code)>[\s\S]*?<\/\1>/g,
  /<p class="chart-readout"[\s\S]*?<\/p>/g,
  /<span class="c-(?:name|path|site)">[\s\S]*?<\/span>/g,
  /<ul class="legend">[\s\S]*?<\/ul>/g,
];

/**
 * R138: the marks a piece of a card really shows, read from its figures: the cells of its tables
 * and the figure spans of its tiles and rows. Heads, captions, titles, drawings and stored labels
 * (rule names, paths) are left out, so a label that spells a mark adds none. The page writes each
 * mark in lower case, which a sentence of the page is not.
 */
export function marksIn(markup: string): TermKey[] {
  let text = markup;
  for (const label of LABELS) text = text.replace(label, " ");
  text = text.replace(/<[^>]*>/g, " ");
  const found: TermKey[] = [];
  if (/\(estimate\b/.test(text)) found.push("estimate");
  if (/partial(?:, so far)?\)/.test(text)) found.push("partial");
  if (/so far\)/.test(text)) found.push("soFar");
  if (/(?<![A-Za-z])no data(?![A-Za-z])/.test(text)) found.push("noData");
  if (/(?<![A-Za-z])not yet collected(?![A-Za-z])/.test(text)) found.push("notYetCollected");
  if (/(?<![A-Za-z])not listed(?![A-Za-z])/.test(text)) found.push("notListed");
  return found;
}

/**
 * R137: a share, in percent (clamped to 0 to 100), as a count in a round base: the smallest of
 * 100, 1,000 and 10,000 in which the rounded count is at least 10, else 10,000 ("about 13 in
 * every 1,000"). A share of zero reads "none"; one under 0.01% reads "fewer than 1 in every
 * 10,000". A figure that is not a number is no figure: null.
 */
export function roundBase(share: number, noun = "requests"): string | null {
  if (!Number.isFinite(share)) return null;
  const percent = Math.min(100, Math.max(0, share));
  if (percent === 0) return "none";
  if (percent < 0.01) return `fewer than 1 in every 10,000 ${noun}`;
  for (const base of [100, 1_000, 10_000]) {
    const count = Math.round((percent / 100) * base);
    if (count >= 10 || base === 10_000) {
      return `about ${count.toLocaleString("en-US")} in every ${base.toLocaleString("en-US")} ${noun}`;
    }
  }
  return null;
}
