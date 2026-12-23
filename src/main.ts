// Vigia 2: one process, two listeners on one store. This file starts them and stops them.
import type { Server } from "bun";
import { type Alerts, startAlerts } from "./alerts";
import { type Env, SettingError } from "./config/common";
import { readDashboardSettings } from "./config/dashboard";
import { readIngestSettings } from "./config/ingest";
import { type Logger, stderrLogger } from "./errors/logger";
import { createHealth } from "./health/health";
import { type Ingest, startIngest } from "./ingest/server";
import { createSender } from "./push";
import { startDashboard } from "./reporting/server";
import { openStore, type Store, StoreError } from "./store";

export interface Running {
  readonly dashboard: Server<undefined>;
  readonly ingest: Ingest;
  stop(): Promise<void>;
}

/** Opens the store and starts the listeners; null when a setting, the store or a bind fails. */
export async function start(env: Env, log: Logger = stderrLogger()): Promise<Running | null> {
  let settings: ReturnType<typeof readDashboardSettings>;
  let ingestSettings: ReturnType<typeof readIngestSettings>;
  try {
    settings = readDashboardSettings(env);
    ingestSettings = readIngestSettings(env);
  } catch (error) {
    if (!(error instanceof SettingError)) throw error;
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

  // The ingest listener starts after the dashboard; until then health has nothing to read.
  let ingest: Ingest | null = null;
  const health = createHealth(
    {
      storeReachable: () => ingest?.health.storeReachable() ?? false,
      lastHitAt: () => ingest?.health.lastHitAt() ?? null,
      dropsToday: () => ingest?.health.dropsToday() ?? {},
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
        pushContact: settings.pushContact !== null,
      },
      { hostname: settings.address, port: settings.port },
    );
  } catch {
    log.fail("V200", "the dashboard listener could not bind");
    store.close();
    return null;
  }
  log.info("dashboard listener started");

  let counting: Ingest;
  try {
    counting = startIngest({
      store,
      log,
      timeZone: settings.timeZone,
      port: ingestSettings.ingestPort,
      hostname: ingestSettings.ingestHost,
      addressHeader: ingestSettings.addressHeader,
      countryHeader: ingestSettings.countryHeader,
    });
  } catch {
    // startIngest has logged V200.
    await dashboard.stop();
    store.close();
    return null;
  }
  ingest = counting;
  log.info("ingest listener started");

  const { timeZone, pushContact: contact, pushProxy: proxy } = settings;
  const now = () => Date.now();
  if (contact !== null) log.info("notifications can be sent");
  const alerts: Alerts = startAlerts({
    store,
    timeZone,
    now,
    log,
    sender:
      contact === null
        ? null
        : (signingKey) => createSender({ signingKey, contact, proxy, now, log }),
  });

  return {
    dashboard,
    ingest: counting,
    async stop() {
      // A send on its way is left: it can last half a minute, and is sent again after the start.
      alerts.stop();
      // Ingest first: its stop writes the waiting hits (R27) while the store is still open.
      await counting.stop();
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
