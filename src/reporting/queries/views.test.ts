import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type CountedHit, openStore, type Store, withPairs } from "../../store";
import { RANGE_LENGTHS } from "../dates";
import { seedStore } from "../seed";
import { DIRECT, OTHER } from "./lists";
import {
  homeView,
  LIST_DIMENSIONS,
  lastWeek,
  MAX_LIST_ROWS,
  MAX_PAGE_ROWS,
  pageView,
  type QueryContext,
  siteView,
} from "./views";

let dir: string;
const open: Store[] = [];

/** A store that began to count page sources at `began`: before every hit, unless named. */
function storeAt(name: string, timeZone = "UTC", began = 0): Store {
  const store = openStore(join(dir, name), { timeZone, now: () => began });
  open.push(store);
  return store;
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "vigia-reporting-"));
});

afterEach(() => {
  for (const store of open.splice(0)) store.close();
  rmSync(dir, { recursive: true, force: true });
});

const DAY = 86_400_000;
const NOW = Date.UTC(2026, 11, 20, 15, 0);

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

function sum(values: readonly (number | null)[]): number {
  return values.reduce<number>((total, value) => total + (value ?? 0), 0);
}

describe("a site's figures on a small store", () => {
  test("R40 to R45, R57 to R59: exact figures of one site", () => {
    const store = storeAt("small.db");
    const site = store.addSite("example.com", NOW - 14 * DAY);
    store.applyBatch({
      hits: [
        // The range before (8 and 9 days ago): 2 visits on /a.
        hit(site.id, NOW - 9 * DAY, { page: "/a" }),
        hit(site.id, NOW - 8 * DAY, { page: "/a" }),
        // This range: /a 2 visits, /b 3 visits with 4 views, Other 5 visits.
        hit(site.id, NOW - 3 * DAY, { page: "/a", referrer: "news.example.com" }),
        hit(site.id, NOW - 2 * DAY, { page: "/a", campaign: "launch" }),
        hit(site.id, NOW - 2 * DAY, { page: "/b" }),
        hit(site.id, NOW - 2 * DAY, { page: "/b", siteVisit: false, pageVisit: false }),
        hit(site.id, NOW - DAY, { page: "/b" }),
        hit(site.id, NOW, { page: "/b" }),
        ...[1, 2, 3, 4, 5].map(() => hit(site.id, NOW - 2 * DAY, { page: OTHER })),
      ],
      titles: [{ siteId: site.id, page: "/b", title: "Page B" }],
    });
    const context: QueryContext = { store, timeZone: "UTC", now: NOW };

    const view = siteView(context, site.id, { length: "7d" });
    expect(view).not.toBeNull();
    if (view === null) return;
    expect(view.range).toMatchObject({ from: "2026-12-14", to: "2026-12-20", endsToday: true });
    expect(view.series.bars.map((b) => b.visits)).toEqual([0, 0, 0, 1, 7, 1, 1]);
    expect(view.series.bars.at(-1)?.soFar).toBe(true);
    expect(view.series.busiest).toBe("2026-12-18");
    expect(view.series).toMatchObject({ visits: 10, pageViews: 11, previousVisits: 2 });
    // R403: the visit of the running hour is in the total, not in the change.
    expect(view.series).toMatchObject({ comparedVisits: 9, visitsChange: 350 });
    expect(
      view.pages.map((p) => [p.name, p.visits, p.pageViews, p.title, p.mostNewVisits]),
    ).toEqual([
      ["/b", 3, 4, "Page B", true],
      ["/a", 2, 2, null, false],
      [OTHER, 5, 5, null, false],
    ]);
    // R64: each page row carries its own bars and change, equal to the page's own series.
    const [b, a] = view.pages;
    expect(b?.series?.bars.map((bar) => bar.visits)).toEqual([0, 0, 0, 0, 1, 1, 1]);
    expect(b?.series).toMatchObject({ visits: 3, previousVisits: 0, visitsChange: null });
    expect(a?.series).toMatchObject({ visits: 2, previousVisits: 2, visitsChange: 0 });
    expect(b?.series).toEqual(pageView(context, site.id, "/b", { length: "7d" })?.series);
    expect(view.lists.referrer.map((r) => [r.name, r.visits])).toEqual([
      [DIRECT, 9],
      ["news.example.com", 1],
    ]);
    expect(view.lists.campaign.map((r) => [r.name, r.visits])).toEqual([["launch", 1]]);

    // R480: the site was added 14 days ago, so 30 days draw 15, from the day it was added.
    const month = siteView(context, site.id, { length: "30d" });
    expect(month?.range).toMatchObject({ from: "2026-12-06", to: "2026-12-20" });
    expect(month?.series.bars).toHaveLength(15);
    expect(month?.series.bars[0]?.visits).toBe(0);
    expect(month?.series.visitsChange).toBeNull();
    expect(month?.series.visits).toBe(12);

    // R40: one whole range back no longer ends today and has no running bar.
    const back = siteView(context, site.id, { length: "7d", back: 1 });
    expect(back?.range).toMatchObject({ from: "2026-12-07", to: "2026-12-13", endsToday: false });
    expect(back?.series.bars.map((b) => b.visits)).toEqual([0, 0, 0, 0, 1, 1, 0]);
    expect(back?.series.bars.some((b) => b.soFar)).toBe(false);
    expect(back?.pages.some((p) => p.mostNewVisits)).toBe(false);

    // R45: one page's visits and page views.
    const page = pageView(context, site.id, "/b", { length: "7d" });
    expect(page?.title).toBe("Page B");
    expect(page?.series.bars.map((b) => b.pageViews)).toEqual([0, 0, 0, 0, 2, 1, 1]);
    expect(page?.series).toMatchObject({ visits: 3, pageViews: 4, visitsChange: null });

    expect(siteView(context, 999, { length: "7d" })).toBeNull();
    expect(pageView(context, 999, "/", { length: "7d" })).toBeNull();

    // R45: a page without a title is known by its counts, even in a range where it has none.
    const early = pageView(context, site.id, "/a", { length: "7d", back: 3 });
    expect(early).toMatchObject({ page: "/a", title: null });
    expect(early?.series.visits).toBeNull();
    // A page the site never counted and never titled is unknown.
    expect(pageView(context, site.id, "/nowhere", { length: "7d" })).toBeNull();
  });

  test("R24: days are cut in the instance's time zone at query time", () => {
    const store = storeAt("zone.db", "Europe/Lisbon");
    const site = store.addSite("example.com", Date.UTC(2026, 5, 1));
    // 23:30 UTC on 30 June is 00:30 on 1 July in Lisbon (summer time).
    store.applyBatch({ hits: [hit(site.id, Date.UTC(2026, 5, 30, 23, 30))] });
    const now = Date.UTC(2026, 5, 30, 23, 45);
    const view = siteView({ store, timeZone: "Europe/Lisbon", now }, site.id, { length: "7d" });
    expect(view?.today).toBe("2026-07-01");
    expect(view?.series.bars.at(-1)).toMatchObject({ key: "2026-07-01", visits: 1, soFar: true });
  });
});

describe("a site with many pages", () => {
  test("R64: at most 100 pages are listed; the rest fold into Other, which has no plot", () => {
    const store = storeAt("many.db");
    const site = store.addSite("example.com", NOW - 40 * DAY);
    const hits = Array.from({ length: 120 }, (_, i) =>
      Array.from({ length: 1 + (i % 3) }, () =>
        hit(site.id, NOW - 2 * DAY, { page: `/p${String(i).padStart(3, "0")}` }),
      ),
    ).flat();
    store.applyBatch({ hits: [...hits, hit(site.id, NOW - 9 * DAY, { page: "/p000" })] });
    const view = siteView({ store, timeZone: "UTC", now: NOW }, site.id, { length: "7d" });
    const pages = view?.pages ?? [];
    expect(pages).toHaveLength(MAX_PAGE_ROWS);
    expect(pages.at(-1)?.name).toBe(OTHER);
    expect(pages.at(-1)?.series).toBeNull();
    expect(sum(pages.map((p) => p.visits))).toBe(hits.length);
    expect(pages.slice(0, -1).every((p) => p.series !== null)).toBe(true);
    // The pages listed each have their own series, on 12 months month by month.
    const year = siteView({ store, timeZone: "UTC", now: NOW }, site.id, { length: "12m" });
    const first = year?.pages[0];
    expect(first?.series?.bars.at(-1)?.visits).toBe(first?.visits as number);
  });
});

describe("a site with many referrers and campaigns", () => {
  test("R64, I4: at most 100 rows are listed; the rest fold into Other and the totals hold", () => {
    const store = storeAt("names.db");
    const site = store.addSite("example.com", NOW - 40 * DAY);
    const hits = Array.from({ length: 150 }, (_, i) =>
      hit(site.id, NOW - 2 * DAY, { referrer: `r${i}.example.com`, campaign: `c${i}` }),
    );
    store.applyBatch({ hits });
    const view = siteView({ store, timeZone: "UTC", now: NOW }, site.id, { length: "7d" });
    for (const dimension of ["referrer", "campaign"] as const) {
      const rows = view?.lists[dimension] ?? [];
      expect(rows).toHaveLength(MAX_LIST_ROWS);
      expect(rows.at(-1)?.name).toBe(OTHER);
      expect(sum(rows.map((r) => r.visits))).toBe(hits.length);
    }
  });
});

describe("a value first seen on a later hit of a visit", () => {
  test("R64: a breakdown row with no visits is not listed, in any list", () => {
    const store = storeAt("zero.db");
    const site = store.addSite("example.com", NOW - 10 * DAY);
    const later = { siteVisit: false, pageVisit: false } as const;
    store.applyBatch({
      hits: [
        hit(site.id, NOW - DAY, { campaign: "spring" }),
        // The same visit's later hit brings values its entry hit did not have: 0 visits each.
        hit(site.id, NOW - DAY, {
          ...later,
          campaign: "launch",
          referrer: "news.example.com",
          browser: "Chrome",
          system: "Windows",
          size: "Phone",
          country: "ES",
        }),
      ],
    });
    const view = siteView({ store, timeZone: "UTC", now: NOW }, site.id, { length: "7d" });
    if (view === null) throw new Error("no view");
    expect(view.lists.campaign.map((r) => [r.name, r.visits])).toEqual([["spring", 1]]);
    expect(view.lists.referrer.map((r) => [r.name, r.visits])).toEqual([[DIRECT, 1]]);
    for (const dimension of LIST_DIMENSIONS) {
      expect(view.lists[dimension].every((r) => r.visits > 0)).toBe(true);
      expect(view.lists[dimension]).toHaveLength(1);
    }
  });
});

describe("a seeded store", () => {
  test("I4, I5: list rows add up to the site's totals at every range", () => {
    const store = storeAt("seed.db");
    const sites = seedStore(store, { years: 1, sites: 3, seed: 7, now: NOW });
    const context: QueryContext = { store, timeZone: "UTC", now: NOW };
    for (const site of sites) {
      for (const length of RANGE_LENGTHS) {
        const view = siteView(context, site.id, { length });
        if (view === null || view.series.visits === null) continue;
        expect(sum(view.series.bars.map((b) => b.visits))).toBe(view.series.visits);
        expect(sum(view.pages.map((p) => p.pageViews))).toBe(view.series.pageViews as number);
        for (const dimension of LIST_DIMENSIONS) {
          if (dimension === "campaign") continue;
          const rows = view.lists[dimension];
          expect(sum(rows.map((r) => r.visits))).toBe(view.series.visits);
          expect(sum(rows.map((r) => r.pageViews))).toBe(view.series.pageViews as number);
          expect(rows.at(-1)?.name === OTHER || !rows.some((r) => r.name === OTHER)).toBe(true);
        }
        expect(view.pages.filter((p) => p.mostNewVisits).length).toBeLessThanOrEqual(1);
        // R45: the pages' series add up to the site's page views, bar by bar.
        if (length === "7d") {
          const perPage = view.pages.map(
            (p) => pageView(context, site.id, p.name, { length })?.series.bars ?? [],
          );
          view.series.bars.forEach((bar, i) => {
            const views = perPage.map((bars) => bars[i]?.pageViews ?? null);
            if (bar.pageViews === null) expect(views.every((v) => v === null)).toBe(true);
            else expect(sum(views)).toBe(bar.pageViews);
          });
        }
      }
    }
  });

  test.each([
    // The last hit's local time, in UTC: in a zone off by half an hour the hour it is counted in
    // starts the day before.
    ["Asia/Kolkata", Date.UTC(2026, 11, 10, 18, 40)], // 00:10 on 11 Dec
    ["Asia/Kolkata", Date.UTC(2026, 11, 10, 19, 10)], // 00:40
    ["Asia/Kathmandu", Date.UTC(2026, 11, 10, 18, 50)], // 00:35
    ["America/New_York", Date.UTC(2026, 11, 11, 2, 0)], // 21:00 on 10 Dec
    ["Pacific/Auckland", Date.UTC(2026, 11, 10, 11, 5)], // 00:05
  ])(
    "R486: in %s the 7 days before the day of a last hit at %p each hold their visit",
    (zone, last) => {
      const store = storeAt(`week-${last}.db`, zone);
      const site = store.addSite("example.com", last - 30 * DAY);
      const days = Array.from({ length: 9 }, (_, i) => hit(site.id, last - i * DAY));
      store.applyBatch({ hits: [...days, hit(site.id, last - 7 * DAY), hit(site.id, last)] });
      const context: QueryContext = { store, timeZone: zone, now: NOW };
      expect(lastWeek(context, store.sites())).toEqual([2, 1, 1, 1, 1, 1, 1]);
    },
  );

  test("R486: the 7 days before add the sites' visits, not page views, and hold 0 for a day without", () => {
    const store = storeAt("week.db");
    const a = store.addSite("a.example.com", NOW - 30 * DAY);
    const b = store.addSite("b.example.com", NOW - 30 * DAY);
    const context: QueryContext = { store, timeZone: "UTC", now: NOW };
    expect(lastWeek(context, store.sites())).toEqual([]);
    const again = { siteVisit: false, pageVisit: false };
    store.applyBatch({
      hits: [hit(a.id, NOW - 3 * DAY), hit(a.id, NOW - 2 * DAY, again), hit(b.id, NOW - 3 * DAY)],
    });
    store.applyBatch({ hits: [hit(b.id, NOW - 5 * DAY)] });
    expect(lastWeek(context, store.sites())).toEqual([0, 0, 0, 0, 1, 0, 2]);
    expect(lastWeek(context, store.sites().slice(1))).toEqual([0, 0, 0, 0, 0, 1, 0]);
  });

  test("R43, R57: Home adds the sites up and marks the largest rise", () => {
    const store = storeAt("home.db");
    seedStore(store, { years: 1, sites: 4, seed: 11, now: NOW });
    const context: QueryContext = { store, timeZone: "UTC", now: NOW };
    for (const length of RANGE_LENGTHS) {
      const home = homeView(context, { length });
      home.total.bars.forEach((bar, i) => {
        const parts = home.sites.map((s) => s.series.bars[i]?.visits ?? null);
        if (bar.visits === null) expect(parts.every((v) => v === null)).toBe(true);
        else expect(sum(parts)).toBe(bar.visits);
      });
      const visits = home.sites.map((s) => s.series.visits ?? 0);
      expect([...visits].sort((a, b) => b - a)).toEqual(visits);
      const rises = home.sites
        .filter((s) => s.series.previousVisits !== null)
        .map((s) => (s.series.comparedVisits ?? 0) - (s.series.previousVisits ?? 0));
      const marked = home.sites.filter((s) => s.mostNewVisits);
      if (Math.max(0, ...rises) > 0) {
        expect(marked).toHaveLength(1);
        const best = marked[0];
        expect((best?.series.comparedVisits ?? 0) - (best?.series.previousVisits ?? 0)).toBe(
          Math.max(...rises),
        );
      } else expect(marked).toHaveLength(0);
    }
    // The last site was added 20 days ago: its 30-day range starts not counted, with no change.
    const late = homeView(context, { length: "30d" }).sites.find(
      (s) => s.site.host === "docs.example.com",
    );
    expect(late?.series.bars[0]?.visits).toBeNull();
    expect(late?.series.bars.at(-1)?.visits).not.toBeNull();
    expect(late?.series.visitsChange).toBeNull();
    expect(late?.mostNewVisits).toBe(false);
  });

  test("seed: the same options give the same figures, on example.com hosts only", () => {
    const one = storeAt("one.db");
    const two = storeAt("two.db");
    const options = { years: 0.2, sites: 2, seed: 3, now: NOW };
    seedStore(one, options);
    seedStore(two, options);
    const sites = one.sites();
    expect(sites.every((s) => s.host === "example.com" || s.host.endsWith(".example.com"))).toBe(
      true,
    );
    for (const site of sites) {
      const range = { siteId: site.id, from: "2026-01-01", to: "2026-12-31" };
      expect(one.days(range)).toEqual(two.days(range));
      expect(one.dayBreakdown(range, "referrer")).toEqual(two.dayBreakdown(range, "referrer"));
    }
    expect(() => seedStore(storeAt("bad.db"), { years: 1, sites: 0, seed: 1 })).toThrow(RangeError);
  });
});

describe("a page's sources", () => {
  const WEEK = { length: "7d", back: 0 } as const;
  const names = (rows: readonly { name: string; visits: number }[] | undefined) =>
    rows?.map((row) => [row.name, row.visits]);

  test("R413: a page lists its own sources, sorted, no referrer as Direct, no campaign and no visit left out", () => {
    const store = storeAt("sources.db");
    const site = store.addSite("example.com", NOW - 30 * DAY);
    const at = NOW - 2 * DAY;
    const from = (referrer: string, campaign: string | null, country = "PT") => ({
      pairs: { referrer, campaign, country },
    });
    store.applyBatch({
      hits: [
        hit(site.id, at, { page: "/a", ...from("Other", null) }),
        hit(site.id, at, { page: "/a", ...from("Other", null) }),
        hit(site.id, at, { page: "/a", ...from("Other", "launch", "DE") }),
        hit(site.id, at, { page: "/a", ...from("Google", "launch") }),
        hit(site.id, at, { page: "/a", ...from("Google", null) }),
        hit(site.id, at, { page: "/a", ...from("This site", null) }),
        hit(site.id, at, { page: "/a", ...from("", null) }),
        // A later view of a visit, from a campaign that brought none.
        hit(site.id, at, { page: "/a", pageVisit: false, ...from("Late", "late") }),
        // Another page, and a day before the range.
        hit(site.id, at, { page: "/b", ...from("Elsewhere", "other") }),
        hit(site.id, NOW - 9 * DAY, { page: "/a", ...from("Earlier", null) }),
      ],
    });
    const view = pageView({ store, timeZone: "UTC", now: NOW }, site.id, "/a", WEEK);
    expect(names(view?.lists.referrer)).toEqual([
      ["Google", 2],
      [DIRECT, 1],
      ["This site", 1],
      [OTHER, 3],
    ]);
    expect(names(view?.lists.campaign)).toEqual([["launch", 2]]);
    expect(names(view?.lists.country)).toEqual([
      ["PT", 6],
      ["DE", 1],
    ]);
    expect(view?.listsSince).toBeNull();
  });

  test("R413: a page's list holds at most 100 rows; the rest fold into Other", () => {
    const store = storeAt("many-sources.db");
    const site = store.addSite("example.com", NOW - 30 * DAY);
    store.applyBatch({
      hits: Array.from({ length: 130 }, (_, i) =>
        hit(site.id, NOW - DAY, { referrer: `site${i}.example.com` }),
      ),
    });
    const rows = pageView({ store, timeZone: "UTC", now: NOW }, site.id, "/", WEEK)?.lists.referrer;
    expect(rows).toHaveLength(MAX_LIST_ROWS);
    expect(rows?.at(-1)).toMatchObject({ name: OTHER, visits: 31 });
  });

  test("I9: on a seeded store the referrers, and the countries, add up to the page's visits at every range", () => {
    const store = storeAt("seeded-sources.db");
    const [site] = seedStore(store, { years: 1.2, sites: 1, seed: 5, now: NOW });
    for (const length of RANGE_LENGTHS) {
      for (const back of [0, 1]) {
        const context = { store, timeZone: "UTC", now: NOW };
        const view = pageView(context, site?.id ?? 0, "/docs", { length, back });
        for (const kind of ["referrer", "country"] as const) {
          expect(sum(view?.lists[kind].map((row) => row.visits) ?? [])).toBe(
            view?.series.visits ?? -1,
          );
        }
      }
    }
  });

  test("R416: a site older than the upgrade says the first full day, and counts only from it", () => {
    // The upgrade is 3 days before now, in the middle of 17 Dec.
    const store = storeAt("upgraded.db", "UTC", NOW - 3 * DAY);
    const site = store.addSite("example.com", NOW - 60 * DAY);
    const context: QueryContext = { store, timeZone: "UTC", now: NOW };
    const upgradeDay = hit(site.id, NOW - 3 * DAY + 3_600_000, { referrer: "Partial" });
    store.applyBatch({ hits: [upgradeDay] });
    // On the day itself no day is whole yet: the visit counts, the lists wait.
    const sameDay = pageView({ ...context, now: NOW - 2.8 * DAY }, site.id, "/", WEEK);
    expect(sameDay?.series.visits).toBe(1);
    expect(sameDay?.lists).toEqual({ referrer: [], campaign: [], country: [] });

    store.applyBatch({ hits: [hit(site.id, NOW - 2 * DAY, { referrer: "Google" })] });
    const view = pageView(context, site.id, "/", WEEK);
    expect(view?.series.visits).toBe(2);
    expect(view?.listsSince).toBe("2026-12-18");
    expect(names(view?.lists.referrer)).toEqual([["Google", 1]]);
    // A range that starts on that day is counted whole; one that ends before it has no lists.
    const later = { ...context, now: NOW + 4 * DAY };
    expect(pageView(later, site.id, "/", WEEK)?.listsSince).toBeNull();
    expect(pageView({ ...later, now: later.now - DAY }, site.id, "/", WEEK)?.listsSince).toBe(
      "2026-12-18",
    );
    expect(pageView(later, site.id, "/", { length: "7d", back: 1 })?.lists.referrer).toEqual([]);
  });

  test("R416: a site added after the upgrade counts from its own day and says nothing, its total counting the same days", () => {
    const store = storeAt("added.db", "UTC", NOW - 40 * DAY);
    const site = store.addSite("example.com", NOW - 9 * DAY);
    const added = "2026-12-11";
    store.applyBatch({ hits: [hit(site.id, NOW - 9 * DAY), hit(site.id, NOW - DAY)] });
    const at = (now: number, length: "7d" | "30d" | "12m") =>
      pageView({ store, timeZone: "UTC", now }, site.id, "/", { length, back: 0 });
    expect(at(NOW, "30d")?.range.from).toBe(added);
    expect(at(NOW, "30d")?.listsSince).toBeNull();
    expect(names(at(NOW, "30d")?.lists.referrer)).toEqual([[DIRECT, 2]]);
    expect(at(NOW, "7d")?.listsSince).toBeNull();
    // A week drawn on its third day, and months, which are drawn whole, start before it was added.
    for (const view of [at(NOW - 7 * DAY, "7d"), at(NOW, "12m")]) {
      expect((view?.range.from ?? "") < added).toBe(true);
      expect(view?.listsSince).toBeNull();
      expect(sum(view?.lists.referrer.map((r) => r.visits) ?? [])).toBe(view?.series.visits ?? -1);
    }
  });

  test("R416: a new store counts sources from its first site's first day", () => {
    const store = storeAt("new.db", "UTC", NOW - 20 * DAY);
    const site = store.addSite("example.com", NOW - 20 * DAY + 60_000);
    store.applyBatch({ hits: [hit(site.id, NOW - 20 * DAY + 120_000), hit(site.id, NOW)] });
    for (const length of RANGE_LENGTHS) {
      const view = pageView({ store, timeZone: "UTC", now: NOW }, site.id, "/", { length });
      expect(view?.listsSince).toBeNull();
      expect(sum(view?.lists.referrer.map((r) => r.visits) ?? [])).toBe(view?.series.visits ?? -1);
    }
  });
});

describe("the most read pages of all sites", () => {
  const context = (store: Store): QueryContext => ({ store, timeZone: "UTC", now: NOW });
  const visits = (siteId: number, page: string, count: number, at = NOW - 2 * DAY) =>
    Array.from({ length: count }, () => hit(siteId, at, { page }));
  const listed = (store: Store, length: (typeof RANGE_LENGTHS)[number] = "7d") =>
    homeView(context(store), { length }).mostRead.map((row) => [
      row.site.host,
      row.page,
      row.series.visits,
    ]);

  test("R487: three pages at most, by visits, then site, then path", () => {
    const store = storeAt("most-read.db");
    // Added against the order of the hosts, so that the order comes from the names.
    const b = store.addSite("b.example.com", NOW - 60 * DAY);
    const a = store.addSite("a.example.com", NOW - 60 * DAY);
    store.applyBatch({
      hits: [
        ...visits(b.id, "/", 2),
        ...visits(b.id, "/a", 2),
        ...visits(a.id, "/z", 2),
        ...visits(a.id, "/b", 2),
        ...visits(a.id, "/few", 1),
      ],
    });
    expect(listed(store)).toEqual([
      ["a.example.com", "/b", 2],
      ["a.example.com", "/z", 2],
      ["b.example.com", "/", 2],
    ]);
    store.applyBatch({ hits: visits(b.id, "/a", 1) });
    expect(listed(store)[0]).toEqual(["b.example.com", "/a", 3]);
  });

  test("R487: the same path on two sites is two pages", () => {
    const store = storeAt("same-path.db");
    const a = store.addSite("a.example.com", NOW - 60 * DAY);
    const b = store.addSite("b.example.com", NOW - 60 * DAY);
    store.applyBatch({ hits: [...visits(a.id, "/", 1), ...visits(b.id, "/", 4)] });
    expect(listed(store)).toEqual([
      ["b.example.com", "/", 4],
      ["a.example.com", "/", 1],
    ]);
  });

  test("R487: Other is not a page, nor is a page without a visit listed", () => {
    const store = storeAt("most-read-other.db");
    const site = store.addSite("example.com", NOW - 60 * DAY);
    store.applyBatch({
      hits: [
        ...visits(site.id, OTHER, 9),
        ...visits(site.id, "/a", 1),
        hit(site.id, NOW - DAY, { page: "/seen", siteVisit: false, pageVisit: false }),
      ],
    });
    expect(listed(store)).toEqual([["example.com", "/a", 1]]);
  });

  test("R487: only the range counts, and no visit in it lists nothing", () => {
    const store = storeAt("most-read-range.db");
    const site = store.addSite("example.com", NOW - 60 * DAY);
    expect(listed(store)).toEqual([]);
    store.applyBatch({ hits: visits(site.id, "/old", 5, NOW - 20 * DAY) });
    expect(listed(store)).toEqual([]);
    expect(listed(store, "30d")).toEqual([["example.com", "/old", 5]]);
  });

  test("R487: on a seeded store the list is the first of every site's pages, with their figures", () => {
    const store = storeAt("most-read-seeded.db");
    seedStore(store, { years: 2, sites: 4, seed: 7, now: NOW });
    for (const length of RANGE_LENGTHS) {
      const all = store
        .sites()
        .flatMap((site) =>
          (siteView(context(store), site.id, { length })?.pages ?? [])
            .filter((page) => page.name !== OTHER)
            .map((page) => ({ host: site.host, page: page.name, visits: page.visits })),
        )
        .sort(
          (x, y) =>
            y.visits - x.visits ||
            (x.host < y.host ? -1 : x.host > y.host ? 1 : 0) ||
            (x.page < y.page ? -1 : 1),
        );
      const seen = homeView(context(store), { length }).mostRead;
      expect(
        seen.map((r) => ({ host: r.site.host, page: r.page, visits: r.series.visits })),
      ).toEqual(all.slice(0, 3));
      for (const row of seen) {
        const own = pageView(context(store), row.site.id, row.page, { length })?.series;
        expect(row.series.visitsChange).toBe(own?.visitsChange ?? null);
        expect(row.series.previousVisits).toBe(own?.previousVisits ?? null);
      }
    }
  });
});
