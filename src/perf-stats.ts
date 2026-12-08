// Plain functions for `bun run perf` (R46): the percentile of a sample and the pass/fail decision.

/** R46: the budget for the 95th percentile of a page. */
export const P95_BUDGET_MS = 300;

/** R46: the ranges held to the budget; "-" is a page without a range. Longer ranges are timed only. */
export const BUDGETED_RANGES: readonly string[] = ["30d", "90d", "-"];

/**
 * R46: whether the budget gates the exit code. It does in CI (`CI` set to `true` or `1`) and when asked for with
 * `--gate` or `VIGIA_PERF_GATE=1`; elsewhere the run only reports, as timings on a busy machine
 * mean little.
 */
export function shouldGate(
  env: Readonly<Record<string, string | undefined>>,
  argv: readonly string[],
): boolean {
  return (
    env.CI === "true" || env.CI === "1" || env.VIGIA_PERF_GATE === "1" || argv.includes("--gate")
  );
}

/** R46: the exit code of a run: 1 only when pages are over budget and the run gates. */
export function exitCode(overBudgetCount: number, gate: boolean): 0 | 1 {
  return gate && overBudgetCount > 0 ? 1 : 0;
}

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

/**
 * The measurements at a budgeted range whose 95th percentile is above the budget; a sample
 * without figures also fails.
 */
export function overBudget(results: readonly Measured[], budgetMs = P95_BUDGET_MS): Measured[] {
  return results.filter(
    (r) => BUDGETED_RANGES.includes(r.range) && !(percentile(r.samples, 95) <= budgetMs),
  );
}
