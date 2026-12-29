// The month cache: its pieces and bounds, and a property test that every breakdown and month
// series read through it equals the plain SQL over the counters, across month edges, writes to
// past months, a removed site whose id comes back, and rebuilt day totals.

import { Database } from "bun:sqlite";
import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { dayNumber, dayString, HOUR_MS, hourIndex } from "./days";
import {
  type CountedHit,
  DIMENSIONS,
  type Dimension,
  type NameDayFigures,
  openStore,
  type Store,
  withPairs,
} from "./index";
import {
  MONTH_CACHE_BYTES,
  MONTH_CACHE_ENTRIES,
  MonthCache,
  monthPieces,
  valueBytes,
} from "./month-cache";

const day = (s: string) => dayNumber(s);

describe("month pieces", () => {
  test("R47: a range is cut at month ends, whole only where it covers the month", () => {
    expect(monthPieces(day("2024-01-15"), day("2024-03-31"))).toEqual([
      { month: "2024-01", from: day("2024-01-15"), to: day("2024-01-31"), whole: false },
      { month: "2024-02", from: day("2024-02-01"), to: day("2024-02-29"), whole: true },
      { month: "2024-03", from: day("2024-03-01"), to: day("2024-03-31"), whole: true },
    ]);
    expect(monthPieces(day("2025-12-01"), day("2026-01-01"))).toEqual([
      { month: "2025-12", from: day("2025-12-01"), to: day("2025-12-31"), whole: true },
      { month: "2026-01", from: day("2026-01-01"), to: day("2026-01-01"), whole: false },
    ]);
    expect(monthPieces(day("2026-02-10"), day("2026-02-09"))).toEqual([]);
  });
});

describe("month cache bounds", () => {
  // Names of one length, so every value counts the same bytes.
  const entry = (values: number, length = 4) => ({
    complete: true,
    sums: new Map(
      Array.from({ length: values }, (_, i) => [
        `/${String(i).padStart(length - 1, "0")}`,
        { pageViews: 1, visits: 1, lastDay: 0 },
      ]),
    ),
  });
  const V = valueBytes("/000");

  test("R47: past its entry bound the least recently used entry goes first", () => {
    const cache = new MonthCache(2, 1_000 * V);
    cache.set(1, 1, "2026-01", entry(1));
    cache.set(1, 1, "2026-02", entry(1));
    cache.get(1, 1, "2026-01");
    cache.set(1, 1, "2026-03", entry(1));
    expect(cache.get(1, 1, "2026-02")).toBeUndefined();
    expect(cache.get(1, 1, "2026-01")).toBeDefined();
    expect(cache.get(1, 1, "2026-03")).toBeDefined();
    expect(cache.size).toEqual({ entries: 2, bytes: 2 * V });
  });

  test("R47: past its byte bound entries go until the bytes fit, an entry grown counts again", () => {
    const cache = new MonthCache(100, 10 * V);
    const grown = entry(2);
    cache.set(1, 1, "2026-01", grown);
    cache.set(1, 2, "2026-01", entry(4));
    grown.sums.set("/new", { pageViews: 1, visits: 1, lastDay: 0 });
    cache.set(1, 1, "2026-01", grown);
    expect(cache.size).toEqual({ entries: 2, bytes: 7 * V });
    cache.set(2, 1, "2026-01", entry(5));
    expect(cache.get(1, 2, "2026-01")).toBeUndefined();
    expect(cache.size).toEqual({ entries: 2, bytes: 8 * V });
    cache.set(2, 2, "2026-01", entry(11));
    expect(cache.size).toEqual({ entries: 0, bytes: 0 });
  });

  test("R47: filled with 255-character names the counted bytes stay under 32 MB", () => {
    expect(MONTH_CACHE_BYTES).toBe(32 * 1024 * 1024);
    expect(MONTH_CACHE_ENTRIES).toBe(8_192);
    const cache = new MonthCache();
    const long = entry(2_000, 255);
    const perEntry = 2_000 * valueBytes("x".repeat(255));
    for (let month = 0; month < 100; month++) {
      cache.set(1, 1 + (month % 7), `20${String(month).padStart(4, "0")}`, long);
      expect(cache.size.bytes).toBeLessThanOrEqual(MONTH_CACHE_BYTES);
    }
    const { entries, bytes } = cache.size;
    expect(entries).toBe(Math.floor(MONTH_CACHE_BYTES / perEntry));
    expect(bytes).toBe(entries * perEntry);
  });

  test("R47: forgetting a month or a site leaves the others", () => {
    const cache = new MonthCache();
    cache.set(1, 1, "2026-01", entry(1));
    cache.set(1, 2, "2026-01", entry(1));
    cache.set(1, 1, "2026-02", entry(1));
    cache.set(11, 1, "2026-01", entry(1));
    cache.forgetMonth(1, "2026-01");
    expect(cache.get(1, 1, "2026-01")).toBeUndefined();
    expect(cache.get(1, 2, "2026-01")).toBeUndefined();
    expect(cache.get(1, 1, "2026-02")).toBeDefined();
    expect(cache.get(11, 1, "2026-01")).toBeDefined();
    cache.forgetSite(1);
    expect(cache.get(1, 1, "2026-02")).toBeUndefined();
    expect(cache.get(11, 1, "2026-01")).toBeDefined();
  });
});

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

const ZONES = ["UTC", "Europe/Lisbon", "America/New_York", "Asia/Kolkata", "Pacific/Auckland"];
// Late January to mid May 2026: four month edges and the spring clock changes.
const START = Date.UTC(2026, 0, 20);
const SPAN_DAYS = 110;
const FIRST = dayNumber("2026-01-18");
const LAST = dayNumber("2026-05-12");
// Names whose UTF-16 and UTF-8 orders differ, so the order of the merged rows is tested too.
const PAGES = ["/", "/a", "/b", "/blog/post", "/\u{1F600}", "/\uFFFD", "/\uE000"];
const OTHERS = ["one", "two", "three", "Unknown"];

function hits(seed: number, sites: readonly number[], count: number, from = START): CountedHit[] {
  const g = generator(seed);
  return Array.from({ length: count }, () => {
    const siteVisit = g.next() < 0.4;
    return withPairs({
      siteId: g.pick(sites),
      at: from + g.int(SPAN_DAYS * 24 * HOUR_MS),
      page: g.pick(PAGES),
      referrer: g.pick(OTHERS),
      campaign: g.pick(OTHERS),
      browser: g.pick(OTHERS),
      system: g.pick(OTHERS),
      size: g.pick(OTHERS),
      country: g.pick(OTHERS),
      siteVisit,
      pageVisit: siteVisit || g.next() < 0.5,
    });
  });
}

const code = (dimension: Dimension) => DIMENSIONS.indexOf(dimension) + 1;

// The reads as they were before the cache: one SQL statement each, straight over the counters.
function plainBreakdown(
  raw: Database,
  siteId: number,
  dimension: Dimension,
  from: number,
  to: number,
) {
  return (
    raw
      .query(
        `SELECT n.value AS name, sum(c.page_views) AS pageViews, sum(c.visits) AS visits
         FROM day_counters c JOIN names n ON n.id = c.name_id
         WHERE c.site_id = ? AND c.dimension = ? AND c.day BETWEEN ? AND ?
         GROUP BY c.name_id ORDER BY n.value`,
      )
      .all(siteId, code(dimension), from, to) as {
      name: string;
      pageViews: number;
      visits: number;
    }[]
  ).map((r) => ({ ...r }));
}

function plainSeries(
  raw: Database,
  siteId: number,
  dimension: Dimension,
  names: readonly string[],
  from: number,
  to: number,
  month: boolean,
) {
  const rows = raw
    .query(
      `SELECT n.value AS name, ${month ? "max(c.day)" : "c.day"} AS key,
         sum(c.page_views) AS pageViews, sum(c.visits) AS visits
       FROM day_counters c JOIN names n ON n.id = c.name_id
       WHERE c.site_id = ? AND c.dimension = ? AND c.day BETWEEN ? AND ?
         AND n.value IN (${names.map(() => "?").join(", ") || "NULL"})
       GROUP BY c.name_id, ${month ? "strftime('%Y-%m', c.day * 86400, 'unixepoch')" : "c.day"}
       ORDER BY n.value, key`,
    )
    .all(siteId, code(dimension), from, to, ...names) as {
    name: string;
    key: number;
    pageViews: number;
    visits: number;
  }[];
  return rows.map(({ key, ...r }) => ({ ...r, day: dayString(key) }));
}

let dir: string | undefined;
afterEach(() => {
  if (dir !== undefined) rmSync(dir, { recursive: true, force: true });
  dir = undefined;
});

/** Reads many ranges, twice over so the second pass is served from the cache, and compares. */
function compare(store: Store, raw: Database, sites: readonly number[], seed: number): void {
  const g = generator(seed);
  const ranges: [number, number][] = [
    [FIRST, LAST],
    [dayNumber("2026-02-01"), dayNumber("2026-03-31")],
    [dayNumber("2026-03-01"), dayNumber("2026-03-31")],
    [dayNumber("2026-02-15"), dayNumber("2026-04-30")],
  ];
  for (let i = 0; i < 16; i++) {
    const a = FIRST + g.int(LAST - FIRST + 1);
    const b = FIRST + g.int(LAST - FIRST + 1);
    ranges.push([Math.min(a, b), Math.max(a, b)]);
  }
  for (let pass = 0; pass < 2; pass++) {
    for (const [from, to] of ranges) {
      const siteId = g.pick(sites);
      const dimension = g.pick(DIMENSIONS);
      const span = { siteId, from: dayString(from), to: dayString(to) };
      const what = `seed ${seed}, site ${siteId}, ${dimension}, ${span.from} to ${span.to}`;
      expect(store.dayBreakdown(span, dimension), what).toEqual(
        plainBreakdown(raw, siteId, dimension, from, to),
      );
      const pool = dimension === "page" ? PAGES : OTHERS;
      const names = pool.filter(() => g.next() < 0.6).concat("/never");
      for (const month of [true, false]) {
        expect(store.dayNameSeries(span, dimension, names, month ? "month" : "day"), what).toEqual(
          plainSeries(raw, siteId, dimension, names, from, to, month),
        );
        // Every value at once, in no order: a month is keyed by the last day read of it.
        const pieces = monthPieces(from, to);
        const last = (day: string) =>
          month ? dayString(pieces.find((p) => p.month === day.slice(0, 7))?.to ?? 0) : day;
        const inOrder = (rows: readonly NameDayFigures[]) =>
          rows
            .map((r) => [r.name, r.day, r.visits, r.pageViews])
            .sort((a, b) => (String(a) < String(b) ? -1 : 1));
        const every = store.valueSeries(span, dimension, month ? "month" : "day");
        const plain = plainSeries(raw, siteId, dimension, pool, from, to, month);
        expect(inOrder(every), what).toEqual(
          inOrder(plain.map((r) => ({ ...r, day: last(r.day) }))),
        );
      }
    }
  }
}

describe("month sums kept in memory", () => {
  for (let seed = 1; seed <= 6; seed += 1) {
    const timeZone = ZONES[seed % ZONES.length] as string;

    test(`R47: give the same breakdowns and series as the counters (seed ${seed}, ${timeZone})`, () => {
      dir = mkdtempSync(join(tmpdir(), "vigia-month-cache-"));
      const file = join(dir, "store.db");
      const store = openStore(file, { timeZone });
      const raw = new Database(file);
      try {
        const sites = [
          store.addSite("a.example.com", START).id,
          store.addSite("b.example.com", START).id,
        ];
        store.applyBatch({ hits: hits(seed, sites, 600) });
        compare(store, raw, sites, seed * 31);

        // Late hits land in months already summed.
        store.applyBatch({ hits: hits(seed + 100, sites, 200) });
        compare(store, raw, sites, seed * 37);

        // The last site goes and a new one takes its id; none of its old sums may show.
        const gone = sites[1] as number;
        expect(store.removeSite(gone)).toBe(true);
        const back = store.addSite("c.example.com", START).id;
        expect(back).toBe(gone);
        compare(store, raw, sites, seed * 41);
        store.applyBatch({ hits: hits(seed + 200, [back], 150) });
        compare(store, raw, sites, seed * 43);

        // Hourly counters changed under the store; a rebuild must drop every month sum.
        const hour = hourIndex(START + 40 * 24 * HOUR_MS);
        raw.run(
          `UPDATE hour_counters SET page_views = page_views + 1000 WHERE hour BETWEEN ? AND ?`,
          [hour, hour + 24 * 20],
        );
        store.rebuildDayTotals();
        compare(store, raw, sites, seed * 47);
      } finally {
        raw.close(false);
        store.close();
      }
    });
  }
});
