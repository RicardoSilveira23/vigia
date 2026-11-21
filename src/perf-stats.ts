// Plain functions for `bun run perf` (R46): the percentile of a sample and the pass/fail decision.

/** R46: the budget for the 95th percentile of every page. */
export const P95_BUDGET_MS = 300;

/** The nearest-rank percentile (`p` in 0..100) of a sample; NaN for an empty one. */
export function percentile(samples: readonly number[], p: number): number {
  if (samples.length === 0) return Number.NaN;
  const sorted = [...samples].sort((a, b) => a - b);
  const rank = Math.max(1, Math.ceil((p / 100) * sorted.length));
  return sorted[Math.min(rank, sorted.length) - 1] ?? Number.NaN;
}

export interface Measured {
  readonly route: string;
  readonly range: string;
  readonly samples: readonly number[];
  readonly bytes: number;
}

/** The measurements whose 95th percentile is above the budget; a sample without figures also fails. */
export function overBudget(results: readonly Measured[], budgetMs = P95_BUDGET_MS): Measured[] {
  return results.filter((r) => !(percentile(r.samples, 95) <= budgetMs));
}
