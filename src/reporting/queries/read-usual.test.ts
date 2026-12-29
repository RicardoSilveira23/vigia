// What is usual on real stores (R533, R534, R540a): at the edges of an hour, a day and a month, over
// clock changes, in a half-hour zone, and against a plain count of the hits.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { prng } from "../../ingest/rules/test-gen";
import {
  type CountedHit,
  dayNumber,
  firstHourOf,
  HOUR_MS,
  hourIndex,
  localDay,
  openStore,
  type Store,
  withPairs,
} from "../../store";
import { addDays, addedDay, RANGE_LENGTHS, type RangeLength } from "../dates";
import { sourceView } from "./source";
import { homeView, pageView, type QueryContext, siteView } from "./views";

const DAY = 24 * HOUR_MS;

function hit(siteId: number, at: number, of: Partial<CountedHit> = {}): CountedHit {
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
    ...of,
  });
}

describe("steady traffic, one visit every hour", () => {
  const START = Date.UTC(2026, 0, 1);
  const END = Date.UTC(2027, 11, 1);
  const ZONES = ["UTC", "Asia/Kolkata", "Europe/Lisbon", "Australia/Lord_Howe"] as const;
  const stores = new Map<string, Store>();

  beforeAll(() => {
    for (const zone of ZONES) {
      const store = openStore(":memory:", { timeZone: zone });
      const site = store.addSite("example.com", START);
      const all: CountedHit[] = [];
      for (let at = START; at < END; at += HOUR_MS) all.push(hit(site.id, at));
      store.applyBatch({ hits: all });
      stores.set(zone, store);
    }
  }, 60_000);
  afterAll(() => {
    for (const store of stores.values()) store.close();
  });

  function usual(zone: (typeof ZONES)[number], now: number, length: RangeLength = "7d", back = 0) {
    const context: QueryContext = { store: stores.get(zone) as Store, timeZone: zone, now };
    const site = siteView(context, 1, { length, back });
    const home = homeView(context, { length, back });
    // One site: Home says the same of it and of all sites.
    expect(home.usual).toEqual(site?.usual as (typeof home)["usual"]);
    expect(home.sites[0]?.usual).toEqual(home.usual);
    return { bars: home.usual.bars, today: home.usual.bars.at(-1), soFar: home.usual.soFar };
  }

  test("R534: today and its usual are cut at the hours that have ended", () => {
    const midnight = Date.UTC(2027, 5, 10);
    const today = (ms: number) => {
      const { today: byNow, soFar } = usual("UTC", midnight + ms);
      return [byNow, soFar];
    };
    expect(today(0)).toEqual([0, 0]);
    expect(today(HOUR_MS / 2)).toEqual([0, 0]);
    expect(today(HOUR_MS - 1)).toEqual([0, 0]);
    expect(today(HOUR_MS)).toEqual([1, 1]);
    expect(today(14.5 * HOUR_MS)).toEqual([14, 14]);
    expect(today(DAY - 1)).toEqual([23, 23]);
    expect(usual("UTC", midnight + 14.5 * HOUR_MS).bars).toEqual([24, 24, 24, 24, 24, 24, 14]);
  });

  test("R534: in a zone half an hour off, none of today has ended while its first hour is yesterday's", () => {
    const seen = (h: number, m: number) => {
      const { today, soFar } = usual("Asia/Kolkata", Date.UTC(2027, 5, 9, h, m));
      return [today, soFar];
    };
    expect(seen(18, 15)).toEqual([23, 23]); // 23:45
    expect(seen(18, 30)).toEqual([0, 0]); // midnight
    expect(seen(18, 40)).toEqual([0, 0]); // 00:10
    expect(seen(19, 0)).toEqual([0, 0]); // 00:30
    expect(seen(20, 0)).toEqual([1, 1]); // 01:30
  });

  test("R533, R534: over a clock change days count with the hours they had", () => {
    // Lisbon goes forward on Sunday 28 March 2027 and back on Sunday 31 October.
    const on = (month: number, day: number, h: number) =>
      usual("Europe/Lisbon", Date.UTC(2027, month, day, h, 20));
    // On the short day itself: 13 hours have ended at 14:20.
    expect(on(2, 28, 13)).toMatchObject({ today: 13, soFar: 13 });
    // A week later the short Sunday is one of the 8.
    expect(on(3, 4, 13)).toMatchObject({ today: 14, soFar: 14 });
    expect(on(3, 5, 13).bars.at(-2)).toBe((7 * 24 + 23) / 8);
    // 23:20 on the long day: 24 hours have ended, all an earlier Sunday has.
    expect(on(9, 31, 23)).toMatchObject({ today: 24, soFar: 24 });
    // 23:20 a week after the short day, which had no more than 23.
    expect(on(3, 4, 22)).toMatchObject({ today: 23, soFar: 23 });
    // Lord Howe moves by half an hour, on Sunday 4 April: the day has 24 or 25 whole hours.
    const howe = usual("Australia/Lord_Howe", Date.UTC(2027, 3, 12, 3, 20)).bars.at(-2);
    expect(Math.abs((howe ?? 0) - 24)).toBeLessThanOrEqual(1 / 8);
  });

  test("R533, R534: a month by its finished months, the running one up to the same day and hour", () => {
    const seen = usual("UTC", Date.UTC(2027, 10, 10, 14, 20), "12m");
    const hours = [31, 31, 28, 31, 30, 31, 30, 31, 31, 30, 31].map((days) => days * 24);
    const usualMonth = hours.reduce((sum, n) => sum + n, 0) / 11;
    expect(seen.bars).toEqual([...Array(11).fill(usualMonth), 9 * 24 + 14]);
    expect(seen.soFar).toBe(9 * 24 + 14);
    // Day 31: a shorter month goes to its last day.
    const last = usual("UTC", Date.UTC(2027, 9, 31, 10, 20), "12m");
    const days = [29, 30, 30, 27, 30, 29, 30, 29, 30, 30, 29];
    expect(last.today).toBeCloseTo(days.reduce((sum, n) => sum + n * 24 + 10, 0) / 11, 9);
    expect(last.soFar).toBe(30 * 24 + 10);
  });

  test("R534: a month that has just begun has nothing to compare, and the one before has not ended", () => {
    // 00:10 on 1 November in Kolkata: the hour from 23:30 still runs.
    const early = usual("Asia/Kolkata", Date.UTC(2027, 9, 31, 18, 40), "12m");
    expect([early.today, early.soFar]).toEqual([0, 0]);
    // Its mean leaves October out: ten months, December to September.
    expect(early.bars[0]).toBeCloseTo((304 * 24) / 10, 9);
    expect(usual("Asia/Kolkata", Date.UTC(2027, 9, 31, 19, 0), "12m").bars[0]).toBeCloseTo(
      (335 * 24) / 11,
      9,
    );
  });

  test("R533: a range that has ended has whole days only", () => {
    const seen = usual("UTC", Date.UTC(2027, 5, 10, 14, 20), "30d", 1);
    expect(seen).toMatchObject({ bars: Array(30).fill(24), soFar: null });
  });

  test("R540a: the usual week does not follow the range, and ends with yesterday", () => {
    const store = stores.get("UTC") as Store;
    const context = { store, timeZone: "UTC", now: Date.UTC(2027, 5, 10, 14, 20) };
    for (const length of RANGE_LENGTHS) {
      for (const back of [0, 1]) {
        expect(siteView(context, 1, { length, back })?.week).toEqual({
          days: Array(7).fill(24),
          weeks: 8,
        });
      }
    }
  });
});

describe("a young site and several sites", () => {
  const NOW = Date.UTC(2026, 11, 18, 14, 20); // a Friday
  const at = (daysAgo: number, hour = 9) => Date.UTC(2026, 11, 18 - daysAgo, hour, 30);
  const many = (siteId: number, when: number, count: number) =>
    Array.from({ length: count }, () => hit(siteId, when));

  test("R533, R535: the day of adding is read by the range's own days, and days before it have no usual", () => {
    const store = openStore(":memory:");
    const site = store.addSite("example.com", at(4));
    store.applyBatch({
      hits: [
        ...many(site.id, at(4), 50),
        ...many(site.id, at(3), 2),
        ...many(site.id, at(1), 7),
        ...many(site.id, at(1, 20), 3),
        ...many(site.id, at(0), 5),
        ...many(site.id, at(0, 14), 90),
      ],
    });
    const context = { store, timeZone: "UTC", now: NOW };
    const view = siteView(context, site.id, { length: "7d" });
    // Finished whole days: 2, 0 and 10 visits; by 14:00 they had 2, 0 and 7.
    expect(view?.usual).toEqual({ bars: [null, null, 4, 4, 4, 4, 3], soFar: 5 });
    expect(view?.week).toBeNull();
    // No month was counted whole.
    const year = siteView(context, site.id, { length: "12m" })?.usual;
    expect(year?.bars.every((visits) => visits === null)).toBe(true);
    expect(year?.soFar).toBe(67);
    store.close();
  });

  test("R528, R533: a page and a source have a usual of their own visits, cut today at the same hour", () => {
    const store = openStore(":memory:");
    const site = store.addSite("example.com", at(4));
    const docs = { page: "/docs", referrer: "Google" };
    store.applyBatch({
      hits: [
        ...many(site.id, at(3), 40),
        ...Array.from({ length: 6 }, () => hit(site.id, at(3), docs)),
        ...Array.from({ length: 3 }, () => hit(site.id, at(2, 20), docs)),
        ...Array.from({ length: 2 }, () => hit(site.id, at(0), docs)),
      ],
    });
    const context = { store, timeZone: "UTC", now: NOW };
    const range = { length: "7d", back: 0 } as const;
    // Finished whole days: 6, 3 and 0 visits; by 14:00 they had 6, 0 and 0.
    const own = { bars: [null, null, 3, 3, 3, 3, 2], soFar: 2 };
    expect(pageView(context, site.id, "/docs", range)?.usual).toEqual(own);
    expect(sourceView(context, site.id, "referrer", "Google", range)?.usual).toEqual(own);
    expect(siteView(context, site.id, range)?.usual.bars.at(-1)).not.toBe(2);
    store.close();
  });

  test("R533: over all sites the usual is the sum of theirs, and none without a site that has one", () => {
    const store = openStore(":memory:");
    expect(homeView({ store, timeZone: "UTC", now: NOW }, { length: "7d" }).usual).toEqual({
      bars: [],
      soFar: null,
    });
    const old = store.addSite("old.example.com", at(100));
    const young = store.addSite("young.example.com", at(2));
    store.applyBatch({
      hits: [
        ...many(old.id, at(7), 4),
        ...many(old.id, at(14), 12),
        ...many(young.id, at(1), 6),
        ...many(young.id, at(0), 1),
        ...many(old.id, at(0), 2),
      ],
    });
    const home = homeView({ store, timeZone: "UTC", now: NOW }, { length: "7d" });
    // Fridays of the old site: 4 and 12 in 8 weeks. The young one has one finished day, of 6.
    expect(home.usual).toEqual({ bars: [0, 0, 0, 0, 6, 6, 8], soFar: 3 });
    expect(home.sites.map((s) => s.usual.bars.at(-1))).toEqual([6, 2]);
    store.close();
  });
});

describe("against a plain count of the hits", () => {
  const ZONES = ["UTC", "Europe/Lisbon", "Asia/Kolkata", "Australia/Lord_Howe"];

  test("R533, R534, R540a: usuals are the means of the days and hours they name (property)", () => {
    const next = prng(533);
    for (let run = 0; run < 40; run += 1) {
      const timeZone = ZONES[run % ZONES.length] as string;
      // Around both clock changes of the year.
      const now = Date.UTC(2027, run % 2 === 0 ? 2 : 9, 20) + Math.floor(next() * 30 * DAY);
      const age = Math.floor(next() ** 2 * 400 * DAY);
      const store = openStore(":memory:", { timeZone });
      const site = store.addSite("example.com", now - age);
      const times = Array.from({ length: 1500 }, () => now - Math.floor(next() ** 1.5 * age));
      store.applyBatch({ hits: times.map((time) => hit(site.id, time)) });

      const first = addedDay(site.addedAt, timeZone);
      const running = hourIndex(now);
      const runningDay = localDay(running * HOUR_MS, timeZone);
      const today = localDay(now, timeZone);
      const ended = runningDay < today ? 0 : running - firstHourOf(today, timeZone);
      const ofHits = times.map((time) => {
        const day = localDay(hourIndex(time) * HOUR_MS, timeZone);
        return { day, hour: hourIndex(time) - firstHourOf(day, timeZone) };
      });
      const isWhole = (day: string) => day > first && day < runningDay;
      const count = (day: string, hours = 99) =>
        ofHits.filter((h) => h.day === day && h.hour < hours).length;
      const average = (values: number[]) =>
        values.length === 0 ? null : values.reduce((sum, v) => sum + v, 0) / values.length;

      const length = next() < 0.5 ? "7d" : "30d";
      const back = next() < 0.6 ? 0 : 1;
      const view = siteView({ store, timeZone, now }, site.id, { length, back });
      const days = view?.range.buckets.map((bucket) => bucket.key) ?? [];
      const expected = days.map((day) => {
        if (day < first) return null;
        const same = [1, 2, 3, 4, 5, 6, 7, 8].map((week) => addDays(day, -7 * week));
        const found = same.filter(isWhole);
        const basis = found.length < 2 ? days.filter(isWhole) : found;
        return average(basis.map((other) => count(other, day === today ? ended : 99)));
      });
      const what = `run ${run}, ${timeZone}, now ${now}, added ${first}, ${length} back ${back}`;
      expect(view?.usual.bars, what).toEqual(expected);
      if (back === 0 && first < today) expect(view?.usual.soFar, what).toBe(count(today, ended));

      const last = Array.from({ length: 56 }, (_, i) => addDays(runningDay, -1 - i)).filter(
        isWhole,
      );
      const week = [4, 5, 6, 7, 8, 9, 10].map((n) =>
        last.filter((day) => dayNumber(day) % 7 === n % 7),
      );
      const most = Math.max(...week.map((list) => list.length));
      expect(view?.week, what).toEqual(
        most < 3 || week.some((list) => list.length === 0)
          ? null
          : { weeks: most, days: week.map((list) => average(list.map((d) => count(d))) ?? -1) },
      );
      store.close();
    }
  });
});
