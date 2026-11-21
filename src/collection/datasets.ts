import type { Config } from "../config";
import type { AnalyticsClient } from "./client";
import type { Clock } from "./clock";
import { DAILY_DATASETS } from "./daily";
import { hourlyTotals } from "./hourly";
import { discoverLimits, type ScopeLimits } from "./limits";
import { SECURITY_DATASETS } from "./security";
import type { Store } from "./store";

export type DatasetResult = { readonly ok: true } | { readonly ok: false; readonly reason: string };

export interface DatasetContext {
  readonly client: AnalyticsClient;
  readonly store: Store;
  readonly config: Pick<Config, "zoneTag" | "accountTag" | "sites">;
  /** When the run started; every dataset plans against this one moment. */
  readonly now: Date;
  /** The zone's limits, read once per run and shared by the datasets. */
  zoneLimits(): Promise<ScopeLimits>;
}

export interface Dataset {
  readonly name: string;
  run(context: DatasetContext): Promise<DatasetResult>;
}

/** Later datasets are added here, one line each. */
export const DATASETS: readonly Dataset[] = [hourlyTotals, ...DAILY_DATASETS, ...SECURITY_DATASETS];

export interface RunDeps {
  readonly client: AnalyticsClient;
  readonly store: Store;
  readonly clock: Clock;
  readonly config: DatasetContext["config"];
}

export interface DatasetOutcome {
  readonly dataset: string;
  readonly result: DatasetResult;
}

/** One run: each dataset in turn. A failing dataset is logged (R17) and does not stop the rest. */
export async function runDatasets(
  datasets: readonly Dataset[],
  deps: RunDeps,
): Promise<DatasetOutcome[]> {
  const now = deps.clock.now();
  let limits: Promise<ScopeLimits> | undefined;
  const context: DatasetContext = {
    client: deps.client,
    store: deps.store,
    config: deps.config,
    now,
    zoneLimits: () => {
      limits ??= discoverLimits(deps.client, {
        zoneTag: deps.config.zoneTag,
        accountTag: deps.config.accountTag,
      }).then((found) => found.zone);
      return limits;
    },
  };
  const outcomes: DatasetOutcome[] = [];
  for (const dataset of datasets) {
    const startedAt = deps.clock.now();
    let result: DatasetResult;
    try {
      result = await dataset.run(context);
    } catch (error) {
      // Only the error's kind is kept: its message is not ours to pass on.
      const kind = error instanceof Error ? error.name : "unknown";
      result = { ok: false, reason: `unexpected error (${kind})` };
    }
    const endedAt = deps.clock.now();
    deps.store.logRun({
      dataset: dataset.name,
      startedAt: startedAt.toISOString(),
      endedAt: endedAt.toISOString(),
      outcome: result.ok ? "ok" : "failed",
      reason: result.ok ? null : result.reason,
    });
    outcomes.push({ dataset: dataset.name, result });
  }
  return outcomes;
}
