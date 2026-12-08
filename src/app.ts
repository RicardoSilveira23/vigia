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
import { errorLine } from "./errors/catalogue";
import { splitCode } from "./errors/reason";
import {
  createHandler,
  createPageCache,
  openReadStore,
  type ReportingStore,
  startServer,
} from "./reporting";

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
 * Loads the settings, opens the store, starts the web server and the scheduler. Failing to do so (a bad setting,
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
      return {
        ok: false,
        errors: [errorLine("V100", "VIGIA_DATA: the data store file is not a SQLite database")],
      };
    }
    if (error instanceof SchemaTooNewError) {
      return {
        ok: false,
        errors: [errorLine("V101", "VIGIA_DATA: the data store is newer than this program")],
      };
    }
    return {
      ok: false,
      errors: [errorLine("V102", "VIGIA_DATA: the data store cannot be opened")],
    };
  }

  let reading: ReportingStore;
  let server: ReturnType<typeof startServer>;
  try {
    reading = openReadStore(config.dataDir);
  } catch {
    store.close();
    return {
      ok: false,
      errors: [errorLine("V102", "VIGIA_DATA: the data store cannot be opened")],
    };
  }
  try {
    server = startServer({
      address: config.listen.address,
      port: config.listen.port,
      handler: createHandler({
        sites: config.sites.map((site) => site.hostname),
        allowedHosts: config.allowedHosts,
        datasets: DATASETS.map((dataset) => dataset.name),
        watchedScopes: config.watchedPaths.map((w) => `${w.site} ${w.path}`),
        watchedPaths: config.watchedPaths,
        store: reading,
        clock: deps.clock,
        log: deps.log,
        // R286: rendered pages are kept until the next run.
        pages: createPageCache(),
      }),
      log: deps.log,
    });
  } catch {
    reading.close();
    store.close();
    return { ok: false, errors: [errorLine("V040", "listen: the address cannot be bound")] };
  }
  const shown = server.hostname.includes(":") ? `[${server.hostname}]` : server.hostname;
  deps.log(`listening on ${shown}:${server.port}`);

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
        if (result.ok) {
          deps.log(`${dataset}: ok`);
          continue;
        }
        // R211: the code leads the stored reason; an uncoded one is reported as unexpected.
        const { code, text } = splitCode(result.reason);
        deps.log(errorLine(code ?? "V217", `${dataset}: ${text}`));
      }
    },
    onError: (error) =>
      deps.log(
        errorLine("V051", `run failed (${error instanceof Error ? error.name : "unknown"})`),
      ),
  });
  return {
    ok: true,
    stop: async () => {
      await server.stop();
      await scheduler.stop();
      reading.close();
      store.close();
    },
  };
}
