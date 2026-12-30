// The dashboard in each state the frames draw, for the browser checks and `bun run visual`: the
// seeded preview, first run with no sites (S1), a stopped site and a new one (S3, S5), and no hits
// lately (S4), the first weeks of counting (P9), just after an upgrade (P1) and very many visits
// (V12). Each is a dashboard of its own, its time fixed.

import { Database } from "bun:sqlite";
import { join } from "node:path";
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
import { seedMarks, seedStore } from "../src/reporting/seed";
import { type DashboardDeps, startDashboard } from "../src/reporting/server";
import { type CountedHit, openStore, type Store, withPairs } from "../src/store";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
/** The site of S3: stopped since 23 Aug. */
export const STOPPED_SITE = "old-blog.example.com";
/** The site of S5: added two days ago, never hit. */
export const NEW_SITE = "new-site.example.com";

/** When the store of the upgraded state began to count page sources: 13 Dec 2026, 10:20 UTC. */
const UPGRADED_AT = Date.UTC(2026, 11, 13, 10, 20);

/** The time of the first weeks' states (P9): 23 Dec 2026, 16:03 UTC. */
const EARLY_NOW = Date.UTC(2026, 11, 23, 16, 3);
/** The site whose own screen P9 shows on the fourth day. */
export const EARLY_SITE = "example.com";

export interface Urls {
  /** The seeded preview. */
  readonly normal: string;
  /** No sites (S1). */
  readonly empty: string;
  /** Two sites, neither visited yet (V11). */
  readonly waiting: string;
  /** More sites than the list shows at first (V12). */
  readonly many: string;
  /** As many sites, with very many visits: their figures are shortened (V12). */
  readonly busy: string;
  /** The preview's sites, a stopped one and a new one (S3, S5). */
  readonly stopped: string;
  /** No site hit for 7 hours (S4). */
  readonly quiet: string;
  /** The first day of counting: one site hit, one waiting (P9). */
  readonly day1: string;
  /** The fourth day, three sites (P9). */
  readonly day4: string;
  /** The third week, three sites (P9). */
  readonly week3: string;
  /** The preview's sites, their page sources counted since 14 Dec, as after an upgrade (P1). */
  readonly upgraded: string;
  /** The preview's sites, not marked as sample data, with a push contact set (P7). */
  readonly contact: string;
  /** Four seeded sites and one added three days ago (P9). */
  readonly mixed: string;
}

function hit(siteId: number, at: number, extra: Partial<CountedHit> = {}): CountedHit {
  return withPairs({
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
    ...extra,
  });
}

/** A dashboard on a store, its time fixed. */
export function serve(
  store: Store,
  now: number,
  extra: Partial<DashboardDeps> = {},
): Server<undefined> {
  const log = createLogger({ write: () => {}, now: () => new Date(now) });
  const health = createHealth(
    { storeReachable: () => true, lastHitAt: () => null, dropsToday: () => ({}) },
    log,
  );
  return startDashboard(
    {
      store,
      timeZone: "UTC",
      now: () => now,
      health,
      log,
      ingestOrigin: PREVIEW_INGEST_ORIGIN,
      ...extra,
    },
    { hostname: "127.0.0.1", port: 0 },
  );
}

/** A store that counted page sources from `began`: from the first hit, unless named. */
const opened = (began = 0) => openStore(":memory:", { now: () => began });

export const seeded = (now: number, sites = PREVIEW_SITES, began = 0) => {
  const store = opened(began);
  seedStore(store, { years: PREVIEW_YEARS, sites, seed: 2026, now });
  return store;
};

/** How many sites the state with many of them has. */
export const MANY_SITES = 24;

function manyStore(): Store {
  const store = opened();
  // Half a year holds the range drawn and the one before it.
  seedStore(store, { years: 0.5, sites: MANY_SITES, seed: 2026, now: PREVIEW_NOW });
  return store;
}

/** What each figure of the busy state is multiplied by: its first site has 1.7 million visits. */
const BUSY = 1_331;

/** So many hits would take minutes: a store of few is multiplied in its tables. */
function busyStore(file: string): Store {
  const few = openStore(file, { now: () => 0 });
  seedStore(few, { years: 0.5, sites: MANY_SITES, seed: 2026, now: PREVIEW_NOW });
  seedMarks(few, PREVIEW_NOW);
  few.close();
  const db = new Database(file);
  for (const table of ["hour_counters", "day_counters", "hour_pairs", "day_pairs"])
    db.run(`UPDATE ${table} SET page_views = page_views * ${BUSY}, visits = visits * ${BUSY}`);
  db.close();
  return openStore(file, { now: () => 0 });
}

function waitingStore(): Store {
  const store = opened();
  for (const host of [EARLY_SITE, NEW_SITE]) store.addSite(host, PREVIEW_NOW - 2 * DAY);
  return store;
}

/** Where the visits of the stopped site came from in July: more of each kind than a list first shows. */
const MANY_COUNTRIES = ["PT", "ES", "FR", "DE", "IT", "NL", "BE", "SE", "PL", "IE", "AT", "CH"];

/** The preview's sites, a site stopped since 23 Aug and one never hit (S3, S5). */
function stoppedStore(): Store {
  const store = seeded(PREVIEW_NOW);
  const old = store.addSite(STOPPED_SITE, PREVIEW_NOW - 400 * DAY);
  // Daily visits in the week before the day it stopped: without them its silence is no warning (R486).
  const last = Date.UTC(2026, 7, 23, 9, 40);
  store.applyBatch({ hits: Array.from({ length: 8 }, (_, i) => hit(old.id, last - i * DAY)) });
  store.applyBatch({
    hits: MANY_COUNTRIES.flatMap((country, i) =>
      Array.from({ length: 3 * (MANY_COUNTRIES.length - i) }, (_, k) =>
        hit(old.id, last - (40 + k) * DAY, {
          country,
          referrer: `site-${i + 1}.example.net`,
          campaign: i < 9 ? `letter-${i + 1}` : "",
        }),
      ),
    ),
  });
  store.addSite(NEW_SITE, PREVIEW_NOW - 2 * DAY);
  return store;
}

/** A site of the first weeks: its visits on each day up to today, and when it was last hit. */
interface Plan {
  readonly host: string;
  readonly added: number;
  readonly days: readonly number[];
  readonly last?: number;
}

const EARLY_PAGES = ["/", "/docs", "/blog/first-post"] as const;
const EARLY_REFERRERS = ["", "Google", "forum.example.com"] as const;

/** Adds the sites of P9 with their few visits, spread over pages, referrers and devices. */
function plant(store: Store, plans: readonly Plan[]): Store {
  const today = Math.floor(EARLY_NOW / DAY) * DAY;
  for (const plan of plans) {
    const site = store.addSite(plan.host, plan.added);
    const hits: CountedHit[] = [];
    plan.days.forEach((visits, i) => {
      const isToday = i === plan.days.length - 1;
      const first = today - (plan.days.length - 1 - i) * DAY + (isToday ? 1 : 11) * HOUR;
      for (let j = 0; j < visits; j += 1) {
        const k = hits.length;
        const isLast = isToday && j === visits - 1 && plan.last !== undefined;
        hits.push(
          hit(site.id, isLast ? (plan.last ?? 0) : first + j * (HOUR / 3), {
            page: EARLY_PAGES[(k * 2 + (k % 3 === 0 ? 1 : 0)) % 3] ?? "/",
            referrer: EARLY_REFERRERS[k % 3] ?? "",
            ...(k % 2 === 0 ? {} : { browser: "Safari", system: "iOS", size: "Phone" }),
            country: k % 4 === 0 ? "DE" : "PT",
          }),
        );
      }
    });
    if (hits.length > 0) store.applyBatch({ hits });
  }
  return store;
}

/** The first weeks of P9, each on a store of its own. */
function earlyStores(): Record<"day1" | "day4" | "week3" | "mixed", Store> {
  const today = Math.floor(EARLY_NOW / DAY) * DAY;
  const fourth = Date.UTC(2026, 11, 20, 9);
  const third = Date.UTC(2026, 11, 5, 9);
  const demo = "demo.example.com";
  const blog = "blog.example.com";
  return {
    day1: plant(opened(), [
      { host: EARLY_SITE, added: today + 9 * HOUR, days: [2], last: today + 15.6 * HOUR },
      { host: blog, added: today + 10 * HOUR, days: [] },
    ]),
    day4: plant(opened(), [
      { host: demo, added: fourth, days: [1, 2, 1, 1], last: Date.UTC(2026, 11, 23, 2, 53) },
      { host: EARLY_SITE, added: fourth, days: [1, 2, 2, 0] },
      { host: blog, added: fourth, days: [1, 1, 1, 0] },
    ]),
    week3: plant(opened(), [
      {
        host: EARLY_SITE,
        added: third,
        days: [1, 2, 3, 1, 4, 2, 2, 5, 3, 2, 4, 6, 3, 2, 3, 5, 4, 3, 2],
        last: today + 14 * HOUR,
      },
      {
        host: demo,
        added: third,
        days: [0, 1, 1, 0, 2, 1, 0, 1, 2, 1, 1, 3, 0, 1, 1, 2, 1, 2, 1],
      },
      {
        host: blog,
        added: third,
        days: [0, 1, 0, 0, 1, 1, 0, 1, 0, 0, 1, 2, 0, 0, 1, 0, 1, 1, 0],
      },
    ]),
    mixed: plant(seeded(EARLY_NOW, 4), [
      { host: "new.example.com", added: fourth, days: [3, 6, 4, 2] },
    ]),
  };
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
    const at = (store: Store, now = PREVIEW_NOW, extra: Partial<DashboardDeps> = {}) => {
      stores.push(store);
      const server = serve(store, now, extra);
      servers.push(server);
      return `http://127.0.0.1:${server.port}`;
    };
    const early = earlyStores();
    const urls: Urls = {
      normal: preview.url,
      empty: at(opened()),
      waiting: at(waitingStore()),
      many: at(manyStore()),
      busy: at(busyStore(join(root, "busy.db"))),
      stopped: at(stoppedStore()),
      quiet: at(seeded(PREVIEW_NOW - 7 * HOUR)),
      upgraded: at(seeded(PREVIEW_NOW, PREVIEW_SITES, UPGRADED_AT)),
      contact: at(seeded(PREVIEW_NOW), PREVIEW_NOW, { pushContact: true }),
      day1: at(early.day1, EARLY_NOW),
      day4: at(early.day4, EARLY_NOW),
      week3: at(early.week3, EARLY_NOW),
      mixed: at(early.mixed, EARLY_NOW),
    };
    return { urls, stop };
  } catch (error) {
    await stop();
    throw error;
  }
}
