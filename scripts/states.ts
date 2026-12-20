// The dashboard in each state the frames draw, for the browser checks and `bun run visual`: the
// seeded preview, first run with no sites (S1), a stopped site and a new one (S3, S5), and no hits
// lately (S4). Each is a dashboard of its own, its time fixed at the preview's.

import type { Server } from "bun";
import { createLogger } from "../src/errors/logger";
import { createHealth } from "../src/health/health";
import {
  PREVIEW_INGEST_ORIGIN,
  PREVIEW_NOW,
  PREVIEW_SITES,
  PREVIEW_YEARS,
  startPreview,
} from "../src/preview";
import { seedStore } from "../src/reporting/seed";
import { startDashboard } from "../src/reporting/server";
import { type CountedHit, openStore, type Store } from "../src/store";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
/** The site of S3: stopped since 23 Aug. */
export const STOPPED_SITE = "old-blog.example.com";
/** The site of S5: added two days ago, never hit. */
export const NEW_SITE = "new-site.example.com";

export interface Urls {
  /** The seeded preview. */
  readonly normal: string;
  /** No sites (S1). */
  readonly empty: string;
  /** The preview's sites, a stopped one and a new one (S3, S5). */
  readonly stopped: string;
  /** No site hit for 7 hours (S4). */
  readonly quiet: string;
}

function hit(siteId: number, at: number): CountedHit {
  return {
    siteId,
    at,
    page: "/",
    referrer: "",
    campaign: "",
    browser: "Firefox",
    system: "Linux",
    size: "Laptop",
    country: "PT",
    siteVisit: true,
    pageVisit: true,
  };
}

/** A dashboard on a store, its time fixed at the preview's. */
function serve(store: Store): Server<undefined> {
  const log = createLogger({ write: () => {}, now: () => new Date(PREVIEW_NOW) });
  const health = createHealth(
    { storeReachable: () => true, lastHitAt: () => null, dropsToday: () => ({}) },
    log,
  );
  return startDashboard(
    {
      store,
      timeZone: "UTC",
      now: () => PREVIEW_NOW,
      health,
      log,
      ingestOrigin: PREVIEW_INGEST_ORIGIN,
    },
    { hostname: "127.0.0.1", port: 0 },
  );
}

const seeded = (now: number) => {
  const store = openStore(":memory:");
  seedStore(store, { years: PREVIEW_YEARS, sites: PREVIEW_SITES, seed: 2026, now });
  return store;
};

/** The preview's sites, a site stopped since 23 Aug and one never hit (S3, S5). */
function stoppedStore(): Store {
  const store = seeded(PREVIEW_NOW);
  const old = store.addSite(STOPPED_SITE, PREVIEW_NOW - 400 * DAY);
  store.applyBatch({ hits: [hit(old.id, Date.UTC(2026, 7, 23, 9, 40))] });
  store.addSite(NEW_SITE, PREVIEW_NOW - 2 * DAY);
  return store;
}

/** Every state served at once; `stop` ends the servers and closes the stores. */
export async function startStates(root: string): Promise<{ urls: Urls; stop(): Promise<void> }> {
  const preview = await startPreview({ port: 0, root, quiet: true });
  const servers: Server<undefined>[] = [];
  const stores: Store[] = [];
  const stop = async () => {
    for (const server of servers) await server.stop(true);
    for (const store of stores) store.close();
    await preview.stop();
  };
  try {
    const at = (store: Store) => {
      stores.push(store);
      const server = serve(store);
      servers.push(server);
      return `http://127.0.0.1:${server.port}`;
    };
    const urls: Urls = {
      normal: preview.url,
      empty: at(openStore(":memory:")),
      stopped: at(stoppedStore()),
      quiet: at(seeded(PREVIEW_NOW - 7 * HOUR)),
    };
    return { urls, stop };
  } catch (error) {
    await stop();
    throw error;
  }
}
