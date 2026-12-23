// R21: past the limit of distinct values for a site and day, a new value counts under Other.
// Pure: the caller owns the set of values already counted (from memory or the store).
import { OTHER } from "./drop";

/** `known` holds the distinct values counted so far; returns the value to count. */
export function capDistinct(
  known: { readonly has: (value: string) => boolean; readonly size: number },
  value: string,
  limit: number,
): string {
  if (known.has(value) || known.size < limit) return value;
  return OTHER;
}

/** One string per pair of a page and a name; a cleaned path holds no NUL. */
export function pairKey(page: string, name: string): string {
  return `${page}\u0000${name}`;
}

/**
 * R412: the name to count a page's source under: its own while the pair is known or the day has
 * room for one more, else Other. A page's Other row takes no room.
 */
export function capPair(
  known: { readonly has: (value: string) => boolean; readonly size: number },
  page: string,
  name: string,
  limit: number,
): string {
  if (name === OTHER) return OTHER;
  return capDistinct(known, pairKey(page, name), limit) === OTHER ? OTHER : name;
}
