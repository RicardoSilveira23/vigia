import {
  type Clock,
  createAnalyticsClient,
  DATASETS,
  type FetchLike,
  openStore,
  runDatasets,
  type Scheduler,
  SchemaTooNewError,
  StoreFormatError,
  startScheduler,
} from "./collection";
import { type Env, loadConfig, type ReadTextFile } from "./config";

export interface AppDeps {
  readonly env: Env;
  readonly readTextFile: ReadTextFile;
  readonly fetch: FetchLike;
  readonly clock: Clock;
  readonly log: (line: string) => void;
}

export type StartResult =
  | { readonly ok: true; readonly stop: () => Promise<void> }
  | { readonly ok: false; readonly errors: readonly string[] };

/**
 * Loads the settings, opens the store and starts the scheduler. Failing to do so (a bad setting,
 * a store from a newer version) is a result, not a crash: the caller exits non-zero.
 */
export function startApp(deps: AppDeps): StartResult {
  const loaded = loadConfig(deps.env, deps.readTextFile);
  if (!loaded.ok) return loaded;
  const config = loaded.config;

  let store: ReturnType<typeof openStore>;
  try {
    store = openStore(config.dataDir);
  } catch (error) {
    if (error instanceof StoreFormatError) {
      return { ok: false, errors: ["VIGIA_DATA: the data store file is not a SQLite database"] };
    }
    if (error instanceof SchemaTooNewError) {
      return { ok: false, errors: ["VIGIA_DATA: the data store is newer than this program"] };
    }
    return { ok: false, errors: ["VIGIA_DATA: the data store cannot be opened"] };
  }

  const client = createAnalyticsClient({
    token: config.token,
    fetch: deps.fetch,
    clock: deps.clock,
  });
  deps.log("configuration is valid");
  const scheduler: Scheduler = startScheduler({
    clock: deps.clock,
    run: async () => {
      const outcomes = await runDatasets(DATASETS, { client, store, clock: deps.clock, config });
      for (const { dataset, result } of outcomes) {
        deps.log(result.ok ? `${dataset}: ok` : `${dataset}: failed: ${result.reason}`);
      }
    },
    onError: (error) => deps.log(`run failed (${error instanceof Error ? error.name : "unknown"})`),
  });
  return {
    ok: true,
    stop: async () => {
      await scheduler.stop();
      store.close();
    },
  };
}
