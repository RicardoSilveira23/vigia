// The stores with the most to read, for R47, written straight into the tables of a new store file,
// since going through hits would take minutes for 1.5M rows. Hourly rows are written only for the days
// a change reads by the hour (R403): today and the matching day of each range.
//
// `seedLargeSite`, the site screen at its heaviest: one site with 2,000 pages a day for two years (this
// range and the one before, on 12 months). Shared by the timing test and `bun run perf`. Page sources
// are as many as a day may hold (R412): most names are on one page, and one country is on every page
// that has a pair, for a source's screen. Referrers and campaigns are as many as a day may hold (R21).
// It has as many marked days as a site may (R422).
//
// `seedLargeSites`, the screens over all sites at theirs: see LARGE_SITES.

import { Database } from "bun:sqlite";
import { MAX_MARK_TEXT, MAX_MARKS } from "../src/ingest/marks";
import { PAIR_LIMIT } from "../src/ingest/rules/drop";
import { comparison, RANGE_LENGTHS, rangeAt, sameDayIn, todayIn } from "../src/reporting/dates";
import { DAYS_BACK } from "../src/reporting/queries/usual";
import { openStore } from "../src/store";
import { dayNumber } from "../src/store/days";

const DAY = 86_400_000;
export const LARGE_SITE = "example.com";
export const LARGE_PAGES = 2_000;
const DAYS = 2 * 366;
/** The country every page with a pair has readers from: the names here are those of the pages. */
export const LARGE_COUNTRY = "/docs/page-1";
/** The numbers of the dimensions, as the store writes them. */
const PAGE = 1;
const REFERRER = 2;
const CAMPAIGN = 3;
const BROWSER = 4;
const SYSTEM = 5;
const SIZE = 6;
const COUNTRY = 7;
/** The referrers, one of them none, and the campaigns of a day (R21). */
const VALUES = [
  [REFERRER, 499],
  [CAMPAIGN, 100],
] as const;
/** The id of the name of no referrer: it follows those of the pages. */
const NO_REFERRER = LARGE_PAGES + 1;
/** The names one page is paired with a day, by the number of the kind: referrer, campaign, country. */
const PAIR_NAMES = [
  [REFERRER, 500],
  [CAMPAIGN, 100],
  [COUNTRY, 200],
] as const;

/**
 * Writes the figures of a name on a day, and with `hourly` the same cut over the hours of the day;
 * hours with no view have no row.
 */
function counterWriter(db: Database) {
  const insert = (table: string, time: string) =>
    db.prepare(
      `INSERT INTO ${table} (site_id, dimension, ${time}, name_id, page_views, visits) VALUES (?, ?, ?, ?, ?, ?)`,
    );
  const day = insert("day_counters", "day");
  const hour = insert("hour_counters", "hour");
  const share = (n: number, h: number) => Math.floor(n / 24) + (h < n % 24 ? 1 : 0);
  return {
    count(
      [site, dimension, d, name]: readonly [number, number, number, number],
      views: number,
      visits: number,
      hourly = false,
    ): void {
      day.run(site, dimension, d, name, views, visits);
      if (!hourly) return;
      for (let h = 0; h < 24 && share(views, h) > 0; h++) {
        hour.run(site, dimension, d * 24 + h, name, share(views, h), share(visits, h));
      }
    },
    finalize(): void {
      day.finalize();
      hour.finalize();
    },
  };
}

/**
 * The days with hourly rows: `read`, those a change reads by the hour, and `usual`, those of which
 * what is usual up to this hour reads the site's hours: the same weekdays, and the same day of each
 * month of the range (R534).
 */
function hourlyDays(now: number): { today: number; read: Set<number>; usual: Set<number> } {
  const day = todayIn(now, "UTC");
  const today = dayNumber(day);
  const read = new Set([today]);
  for (const length of RANGE_LENGTHS) {
    const { to } = comparison(rangeAt(length, day), now, "UTC");
    read.add(dayNumber(to) + 1);
  }
  const usual = new Set(
    rangeAt("12m", day).buckets.map((month) => dayNumber(sameDayIn(month.to, day))),
  );
  for (let back = 7; back <= DAYS_BACK; back += 7) usual.add(today - back);
  return { today, read, usual };
}

/** Creates the store at `file` and lets `write` fill it, in one transaction. */
function fill(file: string, write: (db: Database) => void): void {
  openStore(file, { timeZone: "UTC", now: () => 0 }).close();
  const db = new Database(file);
  db.transaction(() => write(db))();
  db.close(false);
}

/** Creates the store at `file` and fills it; `now` is the end of the counted days. */
export function seedLargeSite(file: string, now: number): void {
  fill(file, (db) => {
    db.run("INSERT INTO sites (id, host, added_at, last_hit_at) VALUES (1, ?, ?, ?)", [
      LARGE_SITE,
      now - 3 * 366 * DAY,
      now - 60_000,
    ]);
    const name = db.prepare("INSERT INTO names (id, value) VALUES (?, ?)");
    for (let p = 1; p <= LARGE_PAGES; p++) name.run(p, `/docs/page-${p}`);
    name.run(NO_REFERRER, "");
    const counters = counterWriter(db);
    const pair = db.prepare(
      "INSERT INTO day_pairs (site_id, kind, day, page_id, name_id, page_views, visits) VALUES (1, ?, ?, ?, ?, 2, 1)",
    );
    const hourPair = db.prepare(
      "INSERT INTO hour_pairs (site_id, kind, hour, page_id, name_id, page_views, visits) VALUES (1, ?, ?, ?, ?, 1, ?)",
    );
    /** Page 1 with every name of a kind, then a page each up to the day's limit; ids as in `names`. */
    const pairs = (d: number, hourly: boolean) => {
      for (const [kind, names] of PAIR_NAMES) {
        const add = (p: number, n: number) => {
          pair.run(kind, d, p, n);
          if (!hourly) return;
          // The visit at 9, a second view at 15.
          hourPair.run(kind, d * 24 + 9, p, n, 1);
          hourPair.run(kind, d * 24 + 15, p, n, 0);
        };
        for (let n = 1; n <= names; n++) add(1, n);
        for (let p = 2; p <= PAIR_LIMIT - names + 1; p++)
          add(p, kind === COUNTRY ? 1 : 1 + (p % names));
      }
    };
    const { today, read, usual } = hourlyDays(now);
    for (let d = today - DAYS; d <= today; d++) {
      const hourly = read.has(d);
      let total = 0;
      for (let p = 1; p <= LARGE_PAGES; p++) {
        const visits = 1 + ((Math.floor(4_000 / p) + d) % 40);
        total += visits;
        counters.count([1, PAGE, d, p], visits + 1, visits, hourly);
      }
      const views = total + LARGE_PAGES;
      counters.count([1, 0, d, 0], views, total, hourly || usual.has(d));
      counters.count([1, COUNTRY, d, 1], views, total, hourly);
      counters.count([1, BROWSER, d, 1], total, total);
      let typed = total;
      for (const [dimension, names] of VALUES) {
        for (let n = 1; n <= names; n++) {
          const visits = 1 + ((Math.floor(1_000 / n) + d) % 10);
          if (dimension === REFERRER) typed -= visits;
          counters.count([1, dimension, d, n], visits, visits, hourly);
        }
      }
      counters.count([1, REFERRER, d, NO_REFERRER], typed, typed, hourly || usual.has(d));
      pairs(d, hourly);
    }
    const mark = db.prepare("INSERT INTO marks (site_id, day, text) VALUES (1, ?, ?)");
    for (let i = 0; i < MAX_MARKS; i++) mark.run(today - i, "x".repeat(MAX_MARK_TEXT));
    mark.finalize();
    name.finalize();
    counters.finalize();
    pair.finalize();
    hourPair.finalize();
  });
}

/**
 * Several sites with many names each: the screens over all sites read every name of every site for
 * each day. Five sites, each with about half the names a site may count a day (R21): 1,000 pages, 300
 * referrers and 50 campaigns. Half the pages and campaigns and two in three referrers have the same
 * name on every site, as sites of one owner do: Sources adds those up, and Pages lists each site's
 * apart. Every page has a title. No page sources: none of those screens reads them.
 *
 * Counted for LARGE_SITES_DAYS days, all that 30 days read: the range and the 8 weeks before it, which
 * say what is usual and hold the range before. 12 months read what there is: the first request after a
 * start that sums a whole year of such sites is not timed here.
 */
export const LARGE_SITES = [
  "example.com",
  "blog.example.com",
  "shop.example.com",
  "docs.example.com",
  "news.example.com",
] as const;
export const LARGE_SITES_PAGES = 1_000;
const LARGE_SITES_DAYS = 92;
/** By dimension: the names a site counts a day and how many of them every site has. */
const SITE_NAMES = [
  { dimension: PAGE, names: LARGE_SITES_PAGES, shared: 500, most: 600 },
  { dimension: REFERRER, names: 299, shared: 200, most: 200 },
  { dimension: CAMPAIGN, names: 50, shared: 25, most: 60 },
  { dimension: BROWSER, names: 5, shared: 5, most: 300 },
  { dimension: SYSTEM, names: 5, shared: 5, most: 300 },
  { dimension: SIZE, names: 4, shared: 4, most: 300 },
  { dimension: COUNTRY, names: 60, shared: 60, most: 300 },
] as const;

/** The nth name of a dimension on a site: the first `shared` are those of every site. */
function nameOf(dimension: number, n: number, site: number, shared: number): string {
  const own = n > shared ? `site-${site}-` : "";
  if (dimension === PAGE) return `/docs/${own}page-${n}`;
  if (dimension === REFERRER) return `${own}links-${n}.example.org`;
  return `${own}name-${n}`;
}

/** Creates the store at `file` and fills it with LARGE_SITES; `now` is the end of the counted days. */
export function seedLargeSites(file: string, now: number): void {
  fill(file, (db) => {
    const ids = new Map<string, number>();
    const name = db.prepare("INSERT INTO names (id, value) VALUES (?, ?)");
    const idOf = (value: string) => {
      const id = ids.get(value) ?? ids.size + 1;
      if (!ids.has(value)) name.run(id, value);
      ids.set(value, id);
      return id;
    };
    const title = db.prepare("INSERT INTO titles (site_id, page_id, title) VALUES (?, ?, ?)");
    const none = idOf("");
    const other = idOf("Other");
    const counters = counterWriter(db);
    const { today, read, usual } = hourlyDays(now);
    LARGE_SITES.forEach((host, index) => {
      const site = index + 1;
      db.run("INSERT INTO sites (id, host, added_at, last_hit_at) VALUES (?, ?, ?, ?)", [
        site,
        host,
        now - LARGE_SITES_DAYS * DAY,
        now - 60_000,
      ]);
      const lists = SITE_NAMES.map((list) => ({
        ...list,
        ids: Array.from({ length: list.names }, (_, i) =>
          idOf(nameOf(list.dimension, i + 1, site, list.shared)),
        ),
      }));
      for (const [i, page] of (lists[0]?.ids ?? []).entries())
        title.run(site, page, `Page ${i + 1}`);
      for (let d = today - LARGE_SITES_DAYS; d <= today; d++) {
        const hourly = read.has(d);
        let total = 0;
        for (const { dimension, most, ids: named } of lists) {
          let left = total;
          named.forEach((id, i) => {
            const visits = 1 + Math.floor(most / (i + 1)) + ((i * 7 + site * 3 + d) % 4);
            if (dimension === PAGE) total += visits;
            left -= visits;
            counters.count([site, dimension, d, id], visits + 1, visits, hourly);
          });
          // The other visits, so that each dimension adds up to the site's (I9).
          if (dimension === PAGE) continue;
          const rest = dimension === REFERRER || dimension === CAMPAIGN ? none : other;
          const views = left + LARGE_SITES_PAGES - named.length;
          counters.count([site, dimension, d, rest], views, left, hourly);
        }
        counters.count([site, 0, d, 0], total + LARGE_SITES_PAGES, total, hourly || usual.has(d));
      }
    });
    name.finalize();
    title.finalize();
    counters.finalize();
  });
}
