// The figures of `bun run perf` that need no server, so that tests cover them.

/** R47: every dashboard page within 300 ms at p95. */
export const PAGE_P95_MS = 300;
/** R26: `POST /count` within 5 ms at p95 at 200 hits a second. */
export const COUNT_P95_MS = 5;
export const COUNT_RATE = 200;
/**
 * What the fixed piece of work of `perf.ts` takes on the machine the 300 ms are meant for. The
 * heaviest first request takes 2.1 to 2.4 times the work: about 200 ms there, so one twice as slow
 * is over.
 */
export const REFERENCE_WORK_MS = 90;
/** CI's slowest machine, by its pages: 1.7 times the reference. More would hide a slow page. */
export const MOST_SLOWER = 1.8;

/** The nearest-rank percentile of the samples (`p` from 1 to 100); infinity when there are none. */
export function percentile(samples: readonly number[], p: number): number {
  if (samples.length === 0) return Number.POSITIVE_INFINITY;
  const sorted = [...samples].sort((a, b) => a - b);
  const rank = Math.max(1, Math.ceil((p / 100) * sorted.length));
  return sorted[rank - 1] ?? Number.POSITIVE_INFINITY;
}

/** How many times slower than the reference this machine is, from what the work took on it. */
export function machineFactor(workMs: number): number {
  return workMs / REFERENCE_WORK_MS;
}

/** What a page may take on a machine of this factor: a faster one keeps R47's 300 ms. */
export function pageLimit(factor: number): number {
  return PAGE_P95_MS * Math.min(Math.max(factor, 1), MOST_SLOWER);
}

/** The budgets gate in CI (where `CI` is set) or with `--gate`; elsewhere they are reported. */
export function shouldGate(
  env: Record<string, string | undefined>,
  args: readonly string[],
): boolean {
  return (env.CI !== undefined && env.CI !== "" && env.CI !== "false") || args.includes("--gate");
}

/** The arguments of the run: `--gate` alone or nothing. */
export function knownArguments(args: readonly string[]): boolean {
  return args.every((a) => a === "--gate");
}

/** 1 when something is over its budget and the run gates; else 0. */
export function exitCode(over: number, gate: boolean): number {
  return over > 0 && gate ? 1 : 0;
}
