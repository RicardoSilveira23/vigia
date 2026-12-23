// One source of a site: its visits, the pages it led to and their changes (R414, R416, R404).
import { afterEach, describe, expect, test } from "bun:test";
import { type CountedHit, openStore, type PairNames, type Store, withPairs } from "../../store";
import { RANGE_LENGTHS } from "../dates";
import { seedStore } from "../seed";
import { DIRECT, isSource, OTHER } from "./lists";
import { sourceView } from "./source";
import { MAX_PAGE_ROWS, type QueryContext } from "./views";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const NOW = Date.UTC(2026, 11, 18, 14, 5);

const open: Store[] = [];
function storeAt(began = 0, timeZone = "UTC"): Store {
  const store = openStore(":memory:", { timeZone, now: () => began });
  open.push(store);
  return store;
}
afterEach(() => {
  for (const store of open.splice(0)) store.close();
});

const at = (store: Store, now = NOW, timeZone = "UTC"): QueryContext => ({ store, timeZone, now });

type Extra = Partial<Omit<CountedHit, "pairs">> & { pairs?: Partial<PairNames> };
function hit(siteId: number, when: number, { pairs, ...extra }: Extra = {}): CountedHit {
  const base = withPairs({
    siteId,
    at: when,
    page: "/",
    referrer: "Google",
    campaign: "",
    browser: "Firefox",
    system: "Linux",
    size: "Laptop",
    country: "PT",
    siteVisit: true,
    pageVisit: true,
    ...extra,
  });
  return { ...base, pairs: { ...base.pairs, ...pairs } };
}
const many = (n: number, siteId: number, when: number, extra: Extra = {}) =>
  Array.from({ length: n }, () => hit(siteId, when, extra));

describe("one source over time", () => {
  test("R414: the visits the site counted from it, and the pages paired with it, sorted with Other last", () => {
    const store = storeAt();
    const site = store.addSite("example.com", NOW - 90 * DAY);
    const when = NOW - 2 * DAY;
    store.applyBatch({
      hits: [
        ...many(3, site.id, when, { page: "/b" }),
        ...many(3, site.id, when, { page: "/a" }),
        ...many(5, site.id, when, { page: "Other" }),
        ...many(4, site.id, when, { page: "/c", referrer: "DuckDuckGo" }),
        // A second page of the same visitors: pages can add up to more than the total.
        ...many(6, site.id, when, { page: "/c", siteVisit: false }),
        // Seen again only: no way in, so not listed.
        hit(site.id, when, { page: "/again", siteVisit: false, pageVisit: false }),
      ],
      titles: [{ siteId: site.id, page: "/a", title: "About" }],
    });
    const view = sourceView(at(store), site.id, "referrer", "Google", { length: "30d" });
    expect(view?.series.visits).toBe(11);
    expect(view?.pages.map((p) => [p.name, p.visits, p.title])).toEqual([
      ["/c", 6, null],
      ["/a", 3, "About"],
      ["/b", 3, null],
      ["Other", 5, null],
    ]);
    expect(view?.pagesSince).toBeNull();
    expect(view?.pages.some((p) => p.mostNewVisits)).toBe(false);
    // A row's plot is of the visits its figure counts.
    for (const page of view?.pages ?? []) {
      const bars = page.series?.bars.reduce((sum, bar) => sum + (bar.visits ?? 0), 0);
      expect(bars).toBe(page.visits);
    }
  });

  test("R415: Direct is the visits with no referrer", () => {
    const store = storeAt();
    const site = store.addSite("example.com", NOW - 90 * DAY);
    store.applyBatch({
      hits: [
        ...many(4, site.id, NOW - DAY, { referrer: "" }),
        // On the site's own list a click inside it is Direct; beside a page it is not (R411).
        ...many(2, site.id, NOW - DAY, {
          page: "/next",
          referrer: "",
          siteVisit: false,
          pairs: { referrer: "This site" },
        }),
        ...many(3, site.id, NOW - DAY),
      ],
    });
    const view = sourceView(at(store), site.id, "referrer", DIRECT, { length: "7d" });
    expect(view?.name).toBe(DIRECT);
    expect(view?.series.visits).toBe(4);
    expect(view?.pages.map((p) => [p.name, p.visits])).toEqual([["/", 4]]);
    // Only a referrer is named so.
    expect(sourceView(at(store), site.id, "campaign", DIRECT, { length: "7d" })).toBeNull();
  });

  test("R417: a source never counted has no view; one with no visits in the range shows 0", () => {
    const store = storeAt();
    const site = store.addSite("example.com", NOW - 90 * DAY);
    store.applyBatch({ hits: [hit(site.id, NOW - 40 * DAY, { campaign: "launch" })] });
    const of = (kind: "referrer" | "campaign" | "country", name: string, id = site.id) =>
      sourceView(at(store), id, kind, name, { length: "7d" });
    for (const [kind, name] of [
      ["referrer", "Google"],
      ["campaign", "launch"],
      ["country", "PT"],
    ] as const) {
      expect(of(kind, name)?.series.visits).toBe(0);
      expect(of(kind, name)?.pages).toEqual([]);
    }
    // Known names, of another kind; a page's name; no name; nothing counted; another site.
    expect(of("campaign", "Google")).toBeNull();
    expect(of("country", "launch")).toBeNull();
    expect(of("referrer", "/")).toBeNull();
    expect(of("campaign", "")).toBeNull();
    expect(of("referrer", DIRECT)).toBeNull();
    expect(of("referrer", "google")).toBeNull();
    expect(of("referrer", "Google", 99)).toBeNull();
  });

  test("R415, R417: Other, This site and a site of the instance have no view though they are counted", () => {
    const store = storeAt();
    const site = store.addSite("example.com", NOW - 90 * DAY);
    const other = store.addSite("www.example.org", NOW - 90 * DAY);
    const names = ["Other", "This site", "www.example.org"];
    store.applyBatch({
      hits: [
        ...names.map((name) => hit(site.id, NOW - DAY, { pairs: { referrer: name } })),
        // The site's own list names it without www.
        hit(site.id, NOW - DAY, { referrer: "example.org" }),
        hit(site.id, NOW - DAY, { referrer: "Other", campaign: "Other", country: "Other" }),
        hit(site.id, NOW - DAY, { campaign: "example.org" }),
      ],
    });
    const of = (name: string) => sourceView(at(store), site.id, "referrer", name, { length: "7d" });
    for (const name of [...names, "example.org", "example.com"]) expect(of(name)).toBeNull();
    for (const kind of ["campaign", "country"] as const)
      expect(sourceView(at(store), site.id, kind, OTHER, { length: "7d" })).toBeNull();
    // A campaign may be called like a site.
    expect(
      sourceView(at(store), site.id, "campaign", "example.org", { length: "7d" })?.series.visits,
    ).toBe(1);
    // No longer a site of the instance, it is a source like any other, under both its names.
    store.removeSite(other.id);
    expect(of("example.org")?.series.visits).toBe(1);
    expect(of("www.example.org")?.series.visits).toBe(0);
    expect(of("www.example.org")?.pages.map((p) => p.visits)).toEqual([1]);
  });

  test("R415: which names lead to a screen", () => {
    const hosts = ["example.com", "www.example.org"];
    const leads = (kind: "referrer" | "campaign" | "country", name: string) =>
      isSource(kind, name, hosts);
    for (const name of ["Google", "Direct", "news.example.net", "com.example.app"])
      expect(leads("referrer", name)).toBe(true);
    for (const name of ["Other", "This site", "example.com", "example.org", "www.example.org", ""])
      expect(leads("referrer", name)).toBe(false);
    expect(leads("campaign", "other")).toBe(true);
    expect(leads("campaign", "this site")).toBe(true);
    expect(leads("campaign", "example.com")).toBe(true);
    expect(leads("country", "Unknown")).toBe(true);
    expect(leads("country", "Other")).toBe(false);
  });

  test("R414, R64: at most 100 pages are listed; the rest fold into Other, which has no plot", () => {
    const store = storeAt();
    const site = store.addSite("example.com", NOW - 90 * DAY);
    const hits = Array.from({ length: 130 }, (_, i) =>
      many(1 + (i % 3), site.id, NOW - DAY, { page: `/p-${i}` }),
    ).flat();
    store.applyBatch({ hits });
    const pages =
      sourceView(at(store), site.id, "referrer", "Google", { length: "7d" })?.pages ?? [];
    expect(pages.length).toBe(MAX_PAGE_ROWS);
    expect(pages.at(-1)).toMatchObject({ name: OTHER, series: null });
    expect(pages.reduce((sum, p) => sum + p.visits, 0)).toBe(hits.length);
  });

  test("R403, R414: a page's change compares equal hours of today, read from its source's pairs", () => {
    const store = storeAt();
    const site = store.addSite("example.com", NOW - 90 * DAY);
    const today = Date.UTC(2026, 11, 18);
    const before = today - 7 * DAY;
    store.applyBatch({
      hits: [
        ...many(6, site.id, today + 9 * HOUR),
        // The running hour, and the same and later hours of the day before: in no change.
        ...many(5, site.id, today + 14 * HOUR),
        ...many(4, site.id, before + 9 * HOUR),
        ...many(7, site.id, before + 14 * HOUR),
        // Another source, on both sides.
        ...many(3, site.id, today + 9 * HOUR, { referrer: "DuckDuckGo" }),
        ...many(9, site.id, before + 9 * HOUR, { referrer: "DuckDuckGo" }),
      ],
    });
    const view = sourceView(at(store), site.id, "referrer", "Google", { length: "7d" });
    const figures = { visits: 11, comparedVisits: 6, previousVisits: 4, visitsChange: 50 };
    expect(view?.pages[0]?.series).toMatchObject(figures);
    expect(view?.series).toMatchObject(figures);
  });

  test("I9: with one page only, its row has the figures of the source at every range", () => {
    const zone = "Asia/Kolkata";
    const store = storeAt(0, zone);
    const site = store.addSite("example.com", NOW - 1200 * DAY);
    const hits: CountedHit[] = [];
    for (let i = 0; i < 9000; i += 1) hits.push(hit(site.id, NOW - i * 3 * HOUR));
    store.applyBatch({ hits });
    for (const length of RANGE_LENGTHS)
      for (const back of [0, 1])
        for (const now of [NOW, NOW + 4 * HOUR + 15 * 60_000]) {
          const view = sourceView(at(store, now, zone), site.id, "referrer", "Google", {
            length,
            back,
          });
          expect(view?.series.visitsChange).not.toBeNull();
          expect(view?.pages[0]?.series).toEqual(view?.series as never);
        }
  });

  test("R404: pages show a change only when every day before comes after the first full day of pairs", () => {
    // Counted from 4 Dec 10:20, so 5 Dec is the first full day; 7 days before start on that day.
    const shown = (began: number, now: number) => {
      const store = storeAt(began);
      const site = store.addSite("example.com", NOW - 300 * DAY);
      store.applyBatch({
        hits: Array.from({ length: 40 }, (_, i) => hit(site.id, now - i * 12 * HOUR)),
      });
      const view = sourceView(at(store, now), site.id, "referrer", "Google", { length: "7d" });
      expect(view?.series.visitsChange).not.toBeNull();
      return view?.pages[0]?.series?.visitsChange ?? null;
    };
    const began = Date.UTC(2026, 11, 4, 10, 20);
    expect(shown(began, NOW)).toBeNull();
    expect(shown(began, NOW + DAY)).not.toBeNull();
  });

  test("R416: a site older than its pairs says the first full day, and lists only from it", () => {
    const store = storeAt(Date.UTC(2026, 11, 13, 10, 20));
    const site = store.addSite("example.com", NOW - 300 * DAY);
    store.applyBatch({
      hits: [
        ...many(4, site.id, Date.UTC(2026, 11, 13, 15)),
        ...many(3, site.id, Date.UTC(2026, 11, 14, 15)),
      ],
    });
    const of = (length: "7d" | "30d", back = 0, now = NOW) =>
      sourceView(at(store, now), site.id, "referrer", "Google", { length, back });
    expect(of("30d")?.pagesSince).toBe("2026-12-14");
    expect(of("30d")?.series.visits).toBe(7);
    expect(of("30d")?.pages.map((p) => p.visits)).toEqual([3]);
    // A range that starts on that day or later needs no note; one that ended before it lists nothing.
    expect(of("7d", 0, NOW + 2 * DAY)?.pagesSince).toBeNull();
    expect(of("7d", 1)).toMatchObject({ pagesSince: "2026-12-14", pages: [] });
    // A site added later counts both from its first day.
    const late = store.addSite("late.example.com", NOW - 2 * DAY);
    store.applyBatch({ hits: [hit(late.id, NOW - DAY)] });
    const view = sourceView(at(store), late.id, "referrer", "Google", { length: "30d" });
    expect(view?.pagesSince).toBeNull();
    expect(view?.pages.map((p) => p.visits)).toEqual([1]);
  });

  test("R414: on a seeded store the pages of every source of a kind add up to the site's page visits", () => {
    const store = storeAt();
    const [site] = seedStore(store, { years: 2.2, sites: 1, seed: 9, now: NOW });
    const id = site?.id ?? 0;
    for (const length of RANGE_LENGTHS) {
      const visits = new Map<string, number>();
      for (const country of ["PT", "US", "GB", "DE", "FR", "BR", "Unknown"]) {
        const view = sourceView(at(store), id, "country", country, { length });
        for (const p of view?.pages ?? []) {
          visits.set(p.name, (visits.get(p.name) ?? 0) + p.visits);
          expect(p.series?.visits).toBe(p.visits);
        }
      }
      const range = {
        length,
        from: { "7d": "2026-12-12", "30d": "2026-11-19", "12m": "2026-01-01" },
      };
      const span = { siteId: id, from: range.from[length], to: "2026-12-18" };
      const pages = store.dayBreakdown(span, "page");
      expect([...visits].sort()).toEqual(
        pages.map((p) => [p.name, p.visits] as [string, number]).sort(),
      );
    }
  });
});
