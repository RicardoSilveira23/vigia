// Vigia 2: one process, two listeners on one store. This file starts them and stops them.
import type { Server } from "bun";
import { DashboardSettingError, type Env, readDashboardSettings } from "./config/dashboard";
import { type Logger, stderrLogger } from "./errors/logger";
import { createHealth } from "./health/health";
import { startDashboard } from "./reporting/server";
import { openStore, type Store, StoreError } from "./store";

/** Time of the last accepted hit of any site, or null. */
function lastHitOf(store: Store): number | null {
  const times = store
    .sites()
    .map((s) => s.lastHitAt)
    .filter((t): t is number => t !== null);
  return times.length === 0 ? null : Math.max(...times);
}

export interface Running {
  readonly dashboard: Server<undefined>;
  stop(): Promise<void>;
}

/** Opens the store and starts the listeners; null when a setting, the store or a bind fails. */
export async function start(env: Env, log: Logger = stderrLogger()): Promise<Running | null> {
  let settings: ReturnType<typeof readDashboardSettings>;
  try {
    settings = readDashboardSettings(env);
  } catch (error) {
    if (!(error instanceof DashboardSettingError)) throw error;
    log.fail(error.code, `setting ${error.setting} is wrong`);
    return null;
  }

  let store: Store;
  try {
    store = openStore(settings.storePath, { timeZone: settings.timeZone });
  } catch (error) {
    log.fail(error instanceof StoreError ? error.code : "V100", "the store could not be opened");
    return null;
  }

  const health = createHealth(
    {
      storeReachable: () => {
        store.sites();
        return true;
      },
      lastHitAt: () => lastHitOf(store),
      // Filled by the ingest listener's drop counts when it starts here (R28).
      dropsToday: () => ({}),
    },
    log,
  );

  let dashboard: Server<undefined>;
  try {
    dashboard = startDashboard(
      {
        store,
        timeZone: settings.timeZone,
        now: () => Date.now(),
        health,
        log,
        address: settings.address,
        proxyHosts: settings.hosts,
        ingestOrigin: settings.ingestOrigin,
      },
      { hostname: settings.address, port: settings.port },
    );
  } catch {
    log.fail("V200", "the dashboard listener could not bind");
    store.close();
    return null;
  }
  log.info("dashboard listener started");

  // Hook for the ingest listener: it starts here on the same store, after the dashboard, and its
  // stop (which flushes the hit buffer, R27) runs before the store closes below.

  return {
    dashboard,
    async stop() {
      await dashboard.stop();
      store.close();
    },
  };
}

if (import.meta.main) {
  const log = stderrLogger();
  const running = await start(process.env, log);
  if (running === null) {
    process.exitCode = 1;
  } else {
    const stop = () => {
      running.stop().then(
        () => {
          log.info("stopped");
          process.exit(0);
        },
        () => {
          log.fail("V100", "the store could not be closed cleanly on stop");
          process.exit(1);
        },
      );
    };
    process.once("SIGINT", stop);
    process.once("SIGTERM", stop);
  }
}
