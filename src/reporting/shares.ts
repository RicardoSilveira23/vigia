// Plain functions: no I/O. R163: the parts of one bar split into shares.

/** The most parts shown by name before the rest fold into "Other". */
export const KEPT_PARTS = 4;
export const OTHER = "Other";

export interface Part {
  readonly label: string;
  readonly n: number;
}

export interface Share extends Part {
  /** A whole percentage; the shares of one bar add up to 100. */
  readonly pct: number;
}

/**
 * Whole percentages that add up to 100 (largest remainder): each part takes the floor of its
 * share, and the parts with the largest remainders take the rest, the earlier part first on a tie.
 * All zeros when the counts add up to nothing.
 */
export function percentages(counts: readonly number[]): number[] {
  const total = counts.reduce((a, b) => a + Math.max(0, b), 0);
  if (total <= 0) return counts.map(() => 0);
  const exact = counts.map((n) => (Math.max(0, n) / total) * 100);
  const result = exact.map(Math.floor);
  const order = exact
    .map((v, i) => ({ i, rest: v - Math.floor(v) }))
    .sort((a, b) => b.rest - a.rest || a.i - b.i);
  let left = 100 - result.reduce((a, b) => a + b, 0);
  for (const { i } of order) {
    if (left <= 0) break;
    result[i] = (result[i] ?? 0) + 1;
    left--;
  }
  return result;
}

/**
 * R163: the parts in order of size, the same label added together; the parts beyond the
 * `KEPT_PARTS`th, and any part called "Other", fold into one "Other" that comes last. A part
 * that rounds to 0% is left out of the bar.
 */
export function toShares(parts: readonly Part[]): Share[] {
  const merged = new Map<string, number>();
  for (const p of parts) merged.set(p.label, (merged.get(p.label) ?? 0) + p.n);
  const named = [...merged].filter(([label]) => label !== OTHER).sort((a, b) => b[1] - a[1]);
  const kept = named.slice(0, KEPT_PARTS).map(([label, n]) => ({ label, n }));
  const rest = named.slice(KEPT_PARTS).reduce((a, [, n]) => a + n, merged.get(OTHER) ?? 0);
  const all = rest > 0 || merged.has(OTHER) ? [...kept, { label: OTHER, n: rest }] : kept;
  const pcts = percentages(all.map((p) => p.n));
  return all.flatMap((p, i) => ((pcts[i] ?? 0) > 0 ? [{ ...p, pct: pcts[i] ?? 0 }] : []));
}
