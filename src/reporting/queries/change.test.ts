// The change between ranges on a real store: equal spans of time (R403), only against a range
// before that was counted whole (R404), and the same figures on Home (R405, R406).
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { prng } from "../../ingest/rules/test-gen";
import { type CountedHit, localDay, openStore, type Store, withPairs } from "../../store";
import { RANGE_LENGTHS, type RangeLength } from "../dates";
import { homeView, pageView, type QueryContext, siteView } from "./views";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

function hit(siteId: number, at: number, page = "/"): CountedHit {
  return withPairs({
    siteId,
    at,
    page,
    referrer: "",
    campaign: "",
    browser: "Firefox",
    system: "Linux",
    size: "Laptop",
    country: "PT",
    siteVisit: true,
    pageVisit: true,
  });
}

/** `count` hits at `at`. */
const hits = (siteId: number, at: number, count: number, page = "/") =>
  Array.from({ length: count }, () => hit(siteId, at, page));

describe("steady traffic, one visit every hour", () => {
  const START = Date.UTC(2025, 5, 1);
  const END = Date.UTC(2028, 3, 30);
  // No clock change and a half-hour offset; a clock change of an hour; one of half an hour.
  const ZONES = ["Asia/Kolkata", "Europe/Lisbon", "Australia/Lord_Howe"] as const;
  const stores = new Map<string, Store>();

  // About 75,000 visits: a second alone, more than the default limit on a busy machine.
  beforeAll(() => {
    for (const zone of ZONES) {
      const store = openStore(":memory:", { timeZone: zone });
      const site = store.addSite("example.com", START);
      const all: CountedHit[] = [];
      for (let at = START; at < END; at += HOUR) all.push(hit(site.id, at));
      store.applyBatch({ hits: all });
      stores.set(zone, store);
    }
  }, 60_000);
  afterAll(() => {
    for (const store of stores.values()) store.close();
  });

  /** The change on Home, the site and the page: one figure, and the site's row of the page has it too. */
  function changes(zone: string, now: number, length: RangeLength) {
    const context: QueryContext = { store: stores.get(zone) as Store, timeZone: zone, now };
    const choice = { length };
    const home = homeView(context, choice);
    const id = home.sites[0]?.site.id ?? 0;
    const site = siteView(context, id, choice);
    const all = [
      home.total,
      home.sites[0]?.series,
      site?.series,
      pageView(context, id, "/", choice)?.series,
    ].map((s) => [s?.visitsChange, s?.pageViewsChange, s?.comparedVisits, s?.previousVisits]);
    for (const other of all) expect(other).toEqual(all[0] as (typeof all)[number]);
    const [change, viewsChange, now_, before] = all[0] as [number, number, number, number];
    expect(site?.pages[0]).toMatchObject({ comparedVisits: now_, previousVisits: before });
    expect(viewsChange).toBe(change);
    return { change, now: now_, before };
  }

  test("R403: every hour of a day reads 0 %, from midnight to midnight", () => {
    // 18:30 UTC is midnight in Kolkata.
    const midnight = Date.UTC(2027, 5, 9, 18, 30);
    for (let half = 0; half <= 48; half += 1) {
      for (const length of RANGE_LENGTHS) {
        for (const at of [0, 60_000]) {
          const seen = changes("Asia/Kolkata", midnight + (half * HOUR) / 2 + at, length);
          expect([half, length, seen.change]).toEqual([half, length, 0]);
          if (length !== "12m") expect(seen.now).toBe(seen.before);
        }
      }
    }
  });

  test("R403: the running hour is left out, also when it began yesterday", () => {
    const seven = (h: number, m: number) =>
      changes("Asia/Kolkata", Date.UTC(2027, 5, 9, h, m), "7d");
    // 23:45 local: 23 hours of today have ended.
    expect(seven(18, 15)).toMatchObject({ now: 6 * 24 + 23, before: 6 * 24 + 23 });
    // 00:10 local: the same running hour, now yesterday's, and none of today's.
    expect(seven(18, 40)).toMatchObject({ now: 5 * 24 + 23, before: 5 * 24 + 23 });
    // 00:30 local: that hour has ended.
    expect(seven(19, 0)).toMatchObject({ now: 6 * 24, before: 6 * 24 });
  });

  test("R403: over a clock change the change stays within 1 %", () => {
    // Lisbon goes forward on 28 March 2027 and back on 31 October 2027; Lord Howe by half an hour
    // on 4 April and 3 October 2027.
    const days = [
      ["Europe/Lisbon", Date.UTC(2027, 2, 27)],
      ["Europe/Lisbon", Date.UTC(2027, 9, 30)],
      ["Australia/Lord_Howe", Date.UTC(2027, 3, 3)],
      ["Australia/Lord_Howe", Date.UTC(2027, 9, 2)],
    ] as const;
    for (const [zone, from] of days) {
      for (let hour = 0; hour < 72; hour += 1) {
        for (const length of RANGE_LENGTHS) {
          const seen = changes(zone, from + hour * HOUR + 1_500_000, length);
          expect(Math.abs(seen.change)).toBeLessThanOrEqual(1);
          expect(Math.abs(seen.now - seen.before)).toBeLessThanOrEqual(length === "12m" ? 25 : 1);
        }
      }
    }
  });

  test("R403, R403a: 12 months at 29 February, at day 31 and in the middle of a month", () => {
    const seen = (at: number) => changes("Europe/Lisbon", at, "12m");
    const days = (from: number, to: number) => Math.round((to - from) / DAY);
    // 29 February 2028 at 10:20: against 28 February 2027, the last day that month has.
    expect(seen(Date.UTC(2028, 1, 29, 10, 20))).toEqual({
      change: 0,
      now: days(Date.UTC(2027, 2, 1), Date.UTC(2028, 1, 29)) * 24 + 10,
      before: days(Date.UTC(2026, 2, 1), Date.UTC(2027, 1, 28)) * 24 + 10,
    });
    // 31 March 2028, summer time since the 26th in 2028 and the 28th in 2027.
    expect(seen(Date.UTC(2028, 2, 31, 9, 20))).toEqual({
      change: 0,
      now: days(Date.UTC(2027, 3, 1), Date.UTC(2028, 2, 31)) * 24 + 10,
      before: days(Date.UTC(2026, 3, 1), Date.UTC(2027, 2, 31)) * 24 + 10,
    });
    // 5 January: the 26 days after 5 January a year before are not in the span.
    expect(seen(Date.UTC(2028, 0, 5, 12, 0))).toEqual({
      change: 0,
      now: days(Date.UTC(2027, 1, 1), Date.UTC(2028, 0, 5)) * 24 + 12,
      before: days(Date.UTC(2026, 1, 1), Date.UTC(2027, 0, 5)) * 24 + 12,
    });
  });

  test("R403: any instant, in any of the zones, stays within 1 % (property)", () => {
    const next = prng(403);
    for (let run = 0; run < 150; run += 1) {
      const zone = ZONES[Math.floor(next() * ZONES.length)] as string;
      const now = Date.UTC(2028, 1, 10) + Math.floor(next() * 70 * DAY);
      for (const length of RANGE_LENGTHS) {
        const { change } = changes(zone, now, length);
        if (zone === "Asia/Kolkata") expect([now, length, change]).toEqual([now, length, 0]);
        else expect(Math.abs(change)).toBeLessThanOrEqual(1);
      }
    }
  });

  test("R42: a range that ended before today compares whole ranges", () => {
    const context = { store: stores.get("Asia/Kolkata") as Store, timeZone: "Asia/Kolkata" };
    const now = Date.UTC(2028, 1, 10, 9, 20);
    const view = homeView({ ...context, now }, { length: "7d", back: 1 });
    expect(view.total).toMatchObject({ visits: 168, comparedVisits: 168, previousVisits: 168 });
  });
});

describe("what a change is made from", () => {
  // 15:20 on 20 December 2026: the hour from 15:00 is running.
  const NOW = Date.UTC(2026, 11, 20, 15, 20);
  const at = (daysAgo: number, hour: number) => Date.UTC(2026, 11, 20 - daysAgo, hour, 30);
  const context = (store: Store): QueryContext => ({ store, timeZone: "UTC", now: NOW });

  test("R403, R403b: the total counts every visit; the change only the hours compared", () => {
    const store = openStore(":memory:");
    const site = store.addSite("example.com", NOW - 40 * DAY);
    store.applyBatch({
      hits: [
        ...hits(site.id, at(0, 14), 6), // the last hour that ended
        ...hits(site.id, at(0, 15), 50), // running
        ...hits(site.id, at(3, 23), 4),
        ...hits(site.id, at(7, 14), 5), // the matching day, up to the same hour
        ...hits(site.id, at(7, 15), 70), // after it
        ...hits(site.id, at(9, 23), 3),
      ],
    });
    const view = siteView(context(store), site.id, { length: "7d" });
    expect(view?.series).toMatchObject({
      visits: 60,
      comparedVisits: 10,
      previousVisits: 8,
      visitsChange: 25,
      pageViewsChange: 25,
    });
    store.close();
  });

  test("R404: a change needs every day of the range before to come after the day of adding", () => {
    // The 7 days before run from 7 to 13 December.
    for (const [added, shown] of [
      [Date.UTC(2026, 11, 6, 23, 59), true],
      [Date.UTC(2026, 11, 7, 0, 0), false],
      [Date.UTC(2026, 11, 13, 9, 0), false],
      [Date.UTC(2026, 11, 14, 9, 0), false],
    ] as const) {
      const store = openStore(":memory:");
      const site = store.addSite("example.com", added);
      store.applyBatch({ hits: [...hits(site.id, at(6, 12), 4), ...hits(site.id, at(1, 12), 9)] });
      if (shown) store.applyBatch({ hits: hits(site.id, at(8, 12), 5) });
      const view = siteView(context(store), site.id, { length: "7d" });
      const page = pageView(context(store), site.id, "/", { length: "7d" });
      const home = homeView(context(store), { length: "7d" });
      const compared = shown ? { previousVisits: 5, comparedVisits: 13 } : { previousVisits: null };
      expect(view?.pages[0]).toMatchObject({ visits: 13, ...compared });
      for (const series of [view?.series, page?.series, home.total]) {
        expect(series).toMatchObject({ visits: 13, ...compared });
        expect(series?.visitsChange).toBe(shown ? 160 : null);
      }
      expect(home.sites[0]?.mostNewVisits).toBe(shown);
      store.close();
    }
  });

  test("R405, R406: Home's change adds only the sites that show one, and so does Most new visits", () => {
    const store = openStore(":memory:");
    const old = store.addSite("old.example.com", NOW - 60 * DAY);
    const calm = store.addSite("calm.example.com", NOW - 60 * DAY);
    const young = store.addSite("young.example.com", NOW - 10 * DAY);
    store.applyBatch({
      hits: [
        ...hits(old.id, at(8, 12), 10),
        ...hits(old.id, at(1, 12), 12),
        ...hits(calm.id, at(8, 12), 10),
        ...hits(calm.id, at(1, 12), 11),
        ...hits(calm.id, at(0, 15), 30), // running: no rise yet
        ...hits(young.id, at(8, 12), 1),
        ...hits(young.id, at(1, 12), 90),
      ],
    });
    const home = homeView(context(store), { length: "7d" });
    expect(home.total).toMatchObject({
      visits: 143,
      comparedVisits: 23,
      previousVisits: 20,
      visitsChange: 15,
    });
    expect(home.sites.filter((s) => s.mostNewVisits).map((s) => s.site.host)).toEqual([
      "old.example.com",
    ]);
    store.close();
  });

  test("R403: the change of a page in a list leaves the running hour out", () => {
    for (const length of RANGE_LENGTHS) {
      const store = openStore(":memory:");
      const site = store.addSite("example.com", Date.UTC(2024, 0, 1));
      store.applyBatch({
        hits: [
          ...hits(site.id, at(1, 12), 3, "/a"),
          ...hits(site.id, at(0, 14), 1, "/b"),
          ...hits(site.id, at(0, 15), 9, "/b"),
        ],
      });
      const view = siteView(context(store), site.id, { length });
      expect(view?.pages.map((p) => [p.name, p.visits, p.comparedVisits])).toEqual([
        ["/b", 10, 1],
        ["/a", 3, 3],
      ]);
      store.close();
    }
  });

  test("R403: a day of the store's zone, not of UTC, is the matching day", () => {
    const zone = "America/New_York";
    const store = openStore(":memory:", { timeZone: zone });
    const site = store.addSite("example.com", NOW - 40 * DAY);
    // 21:20 on the 20th in New York is 02:20 on the 21st in UTC.
    const now = Date.UTC(2026, 11, 21, 2, 20);
    expect(localDay(now, zone)).toBe("2026-12-20");
    store.applyBatch({
      hits: [
        ...hits(site.id, now - HOUR, 2),
        ...hits(site.id, now - HOUR - 7 * DAY, 1),
        ...hits(site.id, now - 7 * DAY, 8),
      ],
    });
    const view = siteView({ store, timeZone: zone, now }, site.id, { length: "7d" });
    expect(view?.series).toMatchObject({ visits: 2, previousVisits: 1, visitsChange: 100 });
    store.close();
  });
});
