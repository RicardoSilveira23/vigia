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
