import { describe, expect, test } from "bun:test";
import { HOUR_MS, localDay } from "./days";
import {
  type CountedHit,
  type DayFigures,
  DIMENSIONS,
  type NameFigures,
  openStore,
  type Store,
} from "./index";

// Small seeded generator (mulberry32), so a failing seed can be replayed.
function generator(seed: number) {
  let a = seed >>> 0;
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const int = (n: number) => Math.floor(next() * n);
  const pick = <T>(items: readonly T[]): T => items[int(items.length)] as T;
  return { next, int, pick };
}

const ZONES = ["UTC", "Europe/Lisbon", "America/New_York", "Asia/Kolkata", "Australia/Lord_Howe"];
// Spans the 2026 spring daylight-saving change in Europe and North America.
const START = Date.UTC(2026, 2, 6);
const SPAN_HOURS = 24 * 26;
const VALUES = {
  page: ["/", "/a", "/b", "/blog/post", "/c"],
  referrer: ["", "Google", "news.example.com"],
  campaign: ["", "launch", "mail"],
  browser: ["Firefox", "Chrome", "Safari", "Other"],
  system: ["Linux", "Windows", "iOS", "Android"],
  size: ["Phone", "Tablet", "Laptop", "Large screen", "Unknown"],
  country: ["PT", "US", "Unknown"],
  pairReferrer: ["", "This site", "Google", "blog.example.com", "Other"],
} as const;

function generateHits(seed: number, sites: readonly number[]): CountedHit[] {
  const g = generator(seed);
  return Array.from({ length: 200 + g.int(300) }, () => {
    const siteVisit = g.next() < 0.4;
    const country = g.pick(VALUES.country);
    const campaign = g.pick(VALUES.campaign);
    return {
      siteId: g.pick(sites),
      at: START + g.int(SPAN_HOURS * HOUR_MS),
      page: g.pick(VALUES.page),
      referrer: g.pick(VALUES.referrer),
      campaign,
      browser: g.pick(VALUES.browser),
      system: g.pick(VALUES.system),
      size: g.pick(VALUES.size),
      country,
      siteVisit,
      pageVisit: siteVisit || g.next() < 0.5,
      pairs: {
        referrer: g.pick(VALUES.pairReferrer),
        campaign: campaign === "" ? null : campaign,
        country,
      },
    };
  });
}

function sum(rows: readonly NameFigures[]) {
  return rows.reduce(
    (t, r) => ({ pageViews: t.pageViews + r.pageViews, visits: t.visits + r.visits }),
    { pageViews: 0, visits: 0 },
  );
}

const FIRST_DAY = "2026-03-05";
const LAST_DAY = "2026-04-02";

function snapshot(store: Store, siteId: number) {
  const range = { siteId, from: FIRST_DAY, to: LAST_DAY };
  const days: DayFigures[] = store.days(range);
  const perDay = days.map((d) => ({
    day: d.day,
    dims: DIMENSIONS.map((dim) => store.dayBreakdown({ siteId, from: d.day, to: d.day }, dim)),
  }));
  return { days, perDay };
}

function withStore(timeZone: string, run: (store: Store) => void): void {
  const store = openStore(":memory:", { timeZone });
  try {
    run(store);
  } finally {
    store.close();
  }
}

describe("counters add up", () => {
  for (let seed = 1; seed <= 12; seed += 1) {
    const timeZone = ZONES[seed % ZONES.length] as string;

    test(`R31: I4 holds for every site and hour (seed ${seed}, ${timeZone})`, () => {
      withStore(timeZone, (store) => {
        const sites = [
          store.addSite("a.example.com", START),
          store.addSite("b.example.com", START),
        ];
        const hits = generateHits(
          seed,
          sites.map((s) => s.id),
        );
        const g = generator(seed * 7919);
        for (let i = 0; i < hits.length; ) {
          const size = 1 + g.int(60);
          store.applyBatch({ hits: hits.slice(i, i + size) });
          i += size;
        }

        for (const site of sites) {
          const range = { siteId: site.id, from: START, to: START + SPAN_HOURS * HOUR_MS };
          const mine = hits.filter((h) => h.siteId === site.id);
          const hours = store.hours(range);
          expect(hours.reduce((n, h) => n + h.pageViews, 0)).toBe(mine.length);
          expect(hours.reduce((n, h) => n + h.visits, 0)).toBe(
            mine.filter((h) => h.siteVisit).length,
          );
          for (const hour of hours) {
            const one = { siteId: site.id, from: hour.hour, to: hour.hour };
            for (const dim of DIMENSIONS) {
              const totals = sum(store.hourBreakdown(one, dim));
              expect(totals.pageViews).toBe(hour.pageViews);
              if (dim !== "page") expect(totals.visits).toBe(hour.visits);
            }
            const pageVisits = mine.filter(
              (h) => Math.floor(h.at / HOUR_MS) * HOUR_MS === hour.hour && h.pageVisit,
            ).length;
            expect(sum(store.hourBreakdown(one, "page")).visits).toBe(pageVisits);
          }
        }
      });
    });

    test(`R35: day totals match the hours cut in the zone, and a rebuild is identical (seed ${seed}, ${timeZone})`, () => {
      withStore(timeZone, (store) => {
        const sites = [
          store.addSite("a.example.com", START),
          store.addSite("b.example.com", START),
        ];
        const hits = generateHits(
          seed,
          sites.map((s) => s.id),
        );
        for (let i = 0; i < hits.length; i += 25) store.applyBatch({ hits: hits.slice(i, i + 25) });

        for (const site of sites) {
          const expected = new Map<string, { pageViews: number; visits: number }>();
          for (const h of hits) {
            if (h.siteId !== site.id) continue;
            const day = localDay(Math.floor(h.at / HOUR_MS) * HOUR_MS, timeZone);
            const figures = expected.get(day) ?? { pageViews: 0, visits: 0 };
            figures.pageViews += 1;
            if (h.siteVisit) figures.visits += 1;
            expected.set(day, figures);
          }
          const before = snapshot(store, site.id);
          expect(before.days).toEqual(
            [...expected.entries()]
              .sort(([a], [b]) => a.localeCompare(b))
              .map(([day, f]) => ({ day, ...f })),
          );
          for (const { day, dims } of before.perDay) {
            const total = before.days.find((d) => d.day === day);
            for (const rows of dims) expect(sum(rows).pageViews).toBe(total?.pageViews ?? -1);
          }

          store.rebuildDayTotals();
          expect(snapshot(store, site.id)).toEqual(before);
        }
      });
    });
  }
});
