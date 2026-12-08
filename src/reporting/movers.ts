// Plain functions: no I/O. R267, R268: the pages that rose or fell beyond their site's own change,
// and the log scale their dots are drawn on.
import { compareBytes } from "./read-store";

/** R267: the fewest page views, in the range, for a page to be listed. */
export const MIN_VIEWS = 50;
/** R267: rows in each of Rising and Falling. */
export const SHOWN_MOVERS = 4;

export interface Mover {
  readonly site: string;
  readonly path: string;
  /** Page views in the range, over the paired days. */
  readonly now: number;
  /** Page views over the days they are paired with, in the preceding range. */
  readonly before: number;
  /** The site's own change in page views, in percent. */
  readonly siteChange: number;
}

export type RankedMover<T extends Mover = Mover> = T & {
  /** The page's change, in percent. */
  readonly change: number;
  /** R267: page views multiplied by the difference between the page's change and its site's, in points. */
  readonly score: number;
};

export type Direction = "rising" | "falling";

/** The score of a page with a change; a page with no earlier page views has none. */
export function rankOf<T extends Mover>(entry: T): RankedMover<T> | null {
  if (entry.before <= 0) return null;
  const change = ((entry.now - entry.before) / entry.before) * 100;
  return { ...entry, change, score: entry.now * (change - entry.siteChange) };
}

/**
 * R267: the pages with at least {@link MIN_VIEWS} page views in the range, ranked by score: the
 * highest first for rising (a score above zero), the lowest first for falling (below zero). Ties go
 * to the page with more page views, then site, then path.
 */
export function rankMovers<T extends Mover>(
  entries: readonly T[],
  direction: Direction,
  count = SHOWN_MOVERS,
): RankedMover<T>[] {
  const sign = direction === "rising" ? 1 : -1;
  return entries
    .filter((e) => e.now >= MIN_VIEWS)
    .flatMap((e) => {
      const ranked = rankOf(e);
      return ranked !== null && ranked.score * sign > 0 ? [ranked] : [];
    })
    .sort(
      (a, b) =>
        sign * (b.score - a.score) ||
        b.now - a.now ||
        compareBytes(a.site, b.site) ||
        compareBytes(a.path, b.path),
    )
    .slice(0, count);
}

/**
 * R268: where each figure lies on one log10 scale from the smallest to the largest figure of the
 * list, as a fraction from 0 to 1. A list of one figure value sits in the middle.
 */
export function logScale(figures: readonly number[]): (value: number) => number {
  const logs = figures.map((v) => Math.log10(Math.max(v, 1)));
  const [low, high] = [Math.min(...logs), Math.max(...logs)];
  return (value) => (high === low ? 0.5 : (Math.log10(Math.max(value, 1)) - low) / (high - low));
}
