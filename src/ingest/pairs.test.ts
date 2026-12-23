// Page sources through the real listener on a real store: the names R411 gives, the limits of
// R411a and R412, and I9 over generated hits.
import { Database } from "bun:sqlite";
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createLogger } from "../errors/logger";
import { openStore, type PairKind, type Store, withPairs } from "../store";
import { DISTINCT_LIMITS, OTHER, PAIR_LIMIT } from "./rules";
import { prng } from "./rules/test-gen";
import { compileScript } from "./script";
import { type Ingest, startIngest } from "./server";

const HOUR = 3_600_000;
const T0 = Date.UTC(2026, 5, 1, 10, 0);
const UA =
  "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36";

let dir: string;
let file: string;
let store: Store;
let ingest: Ingest | null;
let now: number;
let visitor: number;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "vigia-pairs-"));
  file = join(dir, "vigia.db");
  ingest = null;
  now = T0;
  visitor = 0;
});

afterEach(async () => {
  await ingest?.stop();
  store.close();
  rmSync(dir, { recursive: true, force: true });
});

function start(timeZone = "UTC"): void {
  ingest = startIngest({
    store,
    log: createLogger({ write: () => undefined, now: () => new Date(T0) }),
    timeZone,
    port: 0,
    hostname: "127.0.0.1",
    addressHeader: "x-client",
    countryHeader: "x-country",
    clock: { now: () => now },
    script: compileScript("/* test */"),
    flushMs: 3_600_000,
  });
}

interface Sent {
  readonly host?: string;
  readonly referrer?: string;
  readonly country?: string;
  /** The same number is the same visitor; a new one each time by default. */
  readonly client?: number;
}

async function send(path: string, o: Sent = {}): Promise<void> {
  const host = o.host ?? "example.com";
  const client = o.client ?? visitor++;
  const res = await fetch(`http://127.0.0.1:${ingest?.port}/count`, {
    method: "POST",
    headers: {
      origin: `https://${host}`,
      "user-agent": UA,
      "content-type": "text/plain;charset=UTF-8",
      "x-client": `10.${client >> 16}.${(client >> 8) & 255}.${client & 255}`,
      "x-country": o.country ?? "PT",
    },
    body: new URLSearchParams({
      p: `https://${host}${path}`,
      t: "",
      r: o.referrer ?? "",
      w: "1280",
    }).toString(),
  });
  if (res.status !== 204) throw new Error(`status ${res.status}`);
}

/** Every pair of a site and kind on a day, as `page name`. */
const pairsOn = (siteId: number, day: string, kind: PairKind) =>
  store.pairsOn(siteId, day, kind).map(({ page, name }) => `${page} ${name}`);

const referrersOf = (siteId: number, page: string) =>
  store
    .dayPairs({ siteId, from: "2026-06-01", to: "2026-06-01" }, "referrer", { page })
    .map((r) => r.name);

describe("the names a page is paired with", () => {
  test("R411: the own host is This site and another listed one its host; the site's own list keeps R17", async () => {
    store = openStore(file);
    const site = store.addSite("example.com", 0).id;
    store.addSite("blog.example.com", 0);
    store.addSite("www.example.org", 0);
    start();
    await send("/own", { referrer: "https://www.example.com/other" });
    await send("/sibling", { referrer: "https://blog.example.com/x" });
    await send("/listed", { referrer: "https://example.org/x" });
    await send("/group", { referrer: "https://www.google.com/" });
    await send("/none");
    ingest?.flush();
    expect(referrersOf(site, "/own")).toEqual(["This site"]);
    expect(referrersOf(site, "/sibling")).toEqual(["blog.example.com"]);
    expect(referrersOf(site, "/listed")).toEqual(["www.example.org"]);
    expect(referrersOf(site, "/group")).toEqual(["Google"]);
    expect(referrersOf(site, "/none")).toEqual([""]);
    const day = { siteId: site, from: "2026-06-01", to: "2026-06-01" };
    expect(store.dayBreakdown(day, "referrer")).toEqual([
      { name: "", pageViews: 3, visits: 3 },
      { name: "Google", pageViews: 1, visits: 1 },
      { name: "example.org", pageViews: 1, visits: 1 },
    ]);
  });

  test("R411a: a referrer or campaign past the site's limit is Other beside the page too", async () => {
    store = openStore(file);
    const site = store.addSite("example.com", 0).id;
    store.addSite("example.org", 0);
    const seeded = (referrer: string, campaign: string) =>
      withPairs({
        siteId: site,
        at: T0,
        siteVisit: true,
        pageVisit: true,
        page: "/seed",
        referrer,
        campaign,
        browser: "Chrome",
        system: "Linux",
        size: "Laptop",
        country: "PT",
      });
    store.applyBatch({
      hits: Array.from({ length: DISTINCT_LIMITS.referrers }, (_, i) =>
        seeded(`r${i}.example.net`, i < DISTINCT_LIMITS.campaigns ? `c${i}` : ""),
      ),
    });
    start();
    await send("/a?utm_campaign=new", { referrer: "https://new.example.net/" });
    await send("/a?utm_campaign=c7", { referrer: "https://r7.example.net/" });
    // Listed, so named by its host beside the page, but the site's own list counted it as Other.
    await send("/b", { referrer: "https://example.org/" });
    // The own host never enters the site's list, so its limit does not reach it.
    await send("/c", { referrer: "https://example.com/" });
    ingest?.flush();
    expect(referrersOf(site, "/a")).toEqual(["Other", "r7.example.net"]);
    expect(referrersOf(site, "/b")).toEqual(["Other"]);
    expect(referrersOf(site, "/c")).toEqual(["This site"]);
    expect(
      pairsOn(site, "2026-06-01", "campaign")
        .filter((p) => p.startsWith("/a "))
        .sort(),
    ).toEqual(["/a Other", "/a c7"]);
  });
});

describe("R412: 1,000 distinct pairs of a kind a day", () => {
  /** Counts `count` hits of new pairs, 40 countries to a page, without a listener's round trip each. */
  async function fill(from: number, count: number): Promise<void> {
    const codes = Array.from(
      { length: 40 },
      (_, i) => `${String.fromCharCode(65 + (i >> 2))}${String.fromCharCode(65 + (i & 3))}`,
    );
    const each = Array.from({ length: count }, (_, i) => from + i);
    for (let at = 0; at < each.length; at += 50) {
      await Promise.all(
        each
          .slice(at, at + 50)
          .map((i) => send(`/p${Math.floor(i / 40)}`, { country: codes[i % 40] ?? "" })),
      );
    }
  }
  const split = (siteId: number, day: string) => {
    const all = pairsOn(siteId, day, "country");
    const other = all.filter((p) => p.endsWith(` ${OTHER}`));
    return { own: all.length - other.length, other: other.length };
  };

  test("R412: a further pair counts under its page's Other, which takes no room; a restart remembers", async () => {
    store = openStore(file);
    const site = store.addSite("example.com", 0).id;
    start();
    await fill(0, PAIR_LIMIT - 1);
    ingest?.flush();
    expect(split(site, "2026-06-01")).toEqual({ own: PAIR_LIMIT - 1, other: 0 });
    await ingest?.stop();

    start();
    await fill(PAIR_LIMIT - 1, 41);
    ingest?.flush();
    // Pages 25 and 26 hold what came after the limit; the referrers have a limit of their own.
    expect(split(site, "2026-06-01")).toEqual({ own: PAIR_LIMIT, other: 1 });
    await ingest?.stop();

    start();
    await send("/p0", { country: "AA" });
    await send("/new", { country: "AA" });
    ingest?.flush();
    expect(split(site, "2026-06-01")).toEqual({ own: PAIR_LIMIT, other: 2 });
    const range = { siteId: site, from: "2026-06-01", to: "2026-06-01" };
    expect(store.dayPairs(range, "country", { page: "/new" })).toEqual([
      { name: OTHER, pageViews: 1, visits: 1 },
    ]);
    expect(store.dayPairs(range, "country", { page: "/p0" })[0]).toEqual({
      name: "AA",
      pageViews: 2,
      visits: 2,
    });
    expect(store.dayPairs(range, "referrer", { page: "/new" })).toEqual([
      { name: "", pageViews: 1, visits: 1 },
    ]);

    now += 24 * HOUR;
    ingest?.tick();
    await send("/new", { country: "AA" });
    ingest?.flush();
    expect(split(site, "2026-06-02")).toEqual({ own: 1, other: 0 });
  }, 20_000);

  test("R412: in a zone half an hour off, the first half hour of a day has the limit of the day it counts for", async () => {
    // 2 June starts at 18:30 UTC in this zone; the hour from 18:00 counts for 1 June.
    now = Date.UTC(2026, 5, 1, 18, 10);
    store = openStore(file, { timeZone: "Asia/Kolkata" });
    const site = store.addSite("example.com", 0).id;
    start("Asia/Kolkata");
    await fill(0, PAIR_LIMIT);
    now = Date.UTC(2026, 5, 1, 18, 40);
    ingest?.tick();
    await send("/late", { country: "AA" });
    ingest?.flush();
    expect(split(site, "2026-06-01")).toEqual({ own: PAIR_LIMIT, other: 1 });
    // A start in that half hour reads the pairs of the same day.
    await ingest?.stop();
    start("Asia/Kolkata");
    await send("/later", { country: "AA" });
    ingest?.flush();
    expect(split(site, "2026-06-01")).toEqual({ own: PAIR_LIMIT, other: 2 });
    now = Date.UTC(2026, 5, 1, 19, 5);
    ingest?.tick();
    await send("/late", { country: "AA" });
    ingest?.flush();
    expect(split(site, "2026-06-02")).toEqual({ own: 1, other: 0 });
  }, 20_000);

  test("R412: Other rows stored before a restart take no room after it", async () => {
    store = openStore(file);
    const site = store.addSite("example.com", 0).id;
    // What a site past its limit of referrers leaves: pages with an Other row, few pairs of their own.
    store.applyBatch({
      hits: Array.from({ length: PAIR_LIMIT }, (_, i) =>
        withPairs({
          siteId: site,
          at: T0,
          siteVisit: true,
          pageVisit: true,
          page: `/seed${i}`,
          referrer: OTHER,
          campaign: "",
          browser: "Chrome",
          system: "Linux",
          size: "Laptop",
          country: OTHER,
        }),
      ),
    });
    start();
    await send("/new", { country: "AA" });
    ingest?.flush();
    expect(split(site, "2026-06-01")).toEqual({ own: 1, other: PAIR_LIMIT });
  });

  test("R418: a site given a removed site's id starts with no pairs counted", async () => {
    store = openStore(file);
    const gone = store.addSite("example.com", 0);
    start();
    await fill(0, PAIR_LIMIT);
    ingest?.flush();
    store.removeSite(gone.id);
    ingest?.tick();
    const next = store.addSite("example.com", 1);
    expect(next.id).toBe(gone.id);
    ingest?.tick();
    await send("/new", { country: "AA" });
    ingest?.flush();
    expect(split(next.id, "2026-06-01")).toEqual({ own: 1, other: 0 });
  }, 20_000);
});

describe("I9: a page's sources add up", () => {
  const ZONES = ["UTC", "America/New_York", "Asia/Kolkata", "Australia/Lord_Howe"];
  for (let seed = 1; seed <= 8; seed += 1) {
    const timeZone = ZONES[seed % ZONES.length] as string;
    test(`I9, R410, R412: every site, hour and page, over restarts and midnights (seed ${seed}, ${timeZone})`, async () => {
      const next = prng(seed);
      const int = (n: number) => Math.floor(next() * n);
      store = openStore(file, { timeZone });
      const hosts = ["example.com", "blog.example.com", "example.org"];
      for (const host of hosts) store.addSite(host, 0);
      const first = now;
      start(timeZone);
      // A few of the pages take most hits; sources come from outside, a sibling, or the site itself.
      for (let i = 0; i < 350; i += 1) {
        const referrer = [
          "",
          "",
          "google.com",
          "news.example.net",
          ...hosts,
          `r${int(60)}.example.net`,
        ];
        const campaign = next() < 0.3 ? `?utm_campaign=c${int(4)}` : "";
        await send(`/p${int(next() < 0.7 ? 3 : 40)}${campaign}`, {
          host: hosts[int(hosts.length)] as string,
          client: int(60),
          country: ["PT", "ES", "FR", "??"][int(4)] as string,
          referrer: ((from) => (from === "" ? "" : `https://${from}/`))(
            referrer[int(referrer.length)] as string,
          ),
        });
        now += int(25 * 60_000);
        if (next() < 0.1) ingest?.tick();
        if (next() < 0.02) {
          await ingest?.stop();
          start(timeZone);
        }
      }
      ingest?.flush();

      let hours = 0;
      for (const { id: siteId } of store.sites()) {
        for (let at = Math.floor(first / HOUR) * HOUR; at <= now; at += HOUR) {
          const hour = { siteId, from: at, to: at };
          for (const page of store.hourBreakdown(hour, "page")) {
            hours += 1;
            for (const kind of ["referrer", "country"] as const) {
              const rows = store.hourPairs(hour, kind, { page: page.name });
              const sum = { name: page.name, pageViews: 0, visits: 0 };
              for (const row of rows) {
                sum.pageViews += row.pageViews;
                sum.visits += row.visits;
              }
              expect(sum).toEqual(page);
            }
          }
          // Campaign pairs hold each hit that has one, once: the site's rows without the unnamed.
          const named = store.hourBreakdown(hour, "campaign").filter((c) => c.name !== "");
          for (const c of named) {
            const pages = store.hourPairs(hour, "campaign", { name: c.name });
            expect(pages.reduce((n, p) => n + p.pageViews, 0)).toBe(c.pageViews);
          }
        }
      }
      expect(hours).toBeGreaterThan(200);

      const days = () => {
        const db = new Database(file, { readonly: true });
        try {
          return db.query("SELECT * FROM day_pairs").values();
        } finally {
          db.close();
        }
      };
      const before = days();
      expect(before.length).toBeGreaterThan(100);
      store.rebuildDayTotals();
      expect(days()).toEqual(before);
    }, 20_000);
  }
});
