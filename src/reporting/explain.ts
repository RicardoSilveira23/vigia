// Plain functions: no I/O. The round-base count of a share (R137); no page carries a "What is this?"
// block any more.
import type { SafeHtml } from "./escape";
import { formatNumber } from "./series";
import type { TermKey } from "./terms";

/**
 * No page carries a "What is this?" block or a caveat paragraph from a card any more (I2 as
 * relaxed, I6): a term is shown by its plain name, and what a caller names is not written.
 */
export function renderExplain(
  _keys: readonly TermKey[],
  _options: { readonly notes?: readonly (string | SafeHtml)[]; readonly scan?: string } = {},
): SafeHtml | null {
  return null;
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
      return `about ${formatNumber(count)} in every ${formatNumber(base)} ${noun}`;
    }
  }
  return null;
}
