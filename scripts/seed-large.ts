// The site screen at its heaviest, for R47: one site with 2,000 pages a day for two years (this
// range and the one before, on 12 months), written straight into the tables of a new store file,
// since going through hits would take minutes for 1.5M rows. Shared by the timing test and
// `bun run perf`. Hourly rows are written only for the days a change reads by the hour (R403): today
// and the matching day of each range. Page sources are as many as a day may hold (R412): most names
// are on one page, and one country is on every page that has a pair, for a source's screen. Referrers
// and campaigns are as many as a day may hold (R21). It has as many marked days as a site may (R422).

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
const COUNTRY = 7;
/** The referrers, one of them none, and the campaigns of a day (R21), by the number of the dimension. */
const REFERRER = 2;
const VALUES = [
  [REFERRER, 499],
  [3, 100],
] as const;
/** The id of the name of no referrer: it follows those of the pages. */
const NO_REFERRER = LARGE_PAGES + 1;
/** The names one page is paired with a day, by the number of the kind: referrer, campaign, country. */
const PAIR_NAMES = [
  [2, 500],
  [3, 100],
  [COUNTRY, 200],
] as const;

/** Creates the store at `file` and fills it; `now` is the end of the counted days. */
export function seedLargeSite(file: string, now: number): void {
  openStore(file, { timeZone: "UTC", now: () => 0 }).close();
  const db = new Database(file);
  db.transaction(() => {
    db.run("INSERT INTO sites (id, host, added_at, last_hit_at) VALUES (1, ?, ?, ?)", [
      LARGE_SITE,
      now - 3 * 366 * DAY,
      now - 60_000,
    ]);
    const name = db.prepare("INSERT INTO names (id, value) VALUES (?, ?)");
    for (let p = 1; p <= LARGE_PAGES; p++) name.run(p, `/docs/page-${p}`);
    name.run(NO_REFERRER, "");
    const count = db.prepare(
      "INSERT INTO day_counters (site_id, dimension, day, name_id, page_views, visits) VALUES (1, ?, ?, ?, ?, ?)",
    );
    const hour = db.prepare(
      "INSERT INTO hour_counters (site_id, dimension, hour, name_id, page_views, visits) VALUES (1, ?, ?, ?, ?, ?)",
    );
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
    /** The same figures cut over the hours of the day; hours with no view have no row. */
    const byHour = (dimension: number, d: number, p: number, views: number, visits: number) => {
      const share = (n: number, h: number) => Math.floor(n / 24) + (h < n % 24 ? 1 : 0);
      for (let h = 0; h < 24 && share(views, h) > 0; h++) {
        hour.run(dimension, d * 24 + h, p, share(views, h), share(visits, h));
      }
    };
    const day = todayIn(now, "UTC");
    const today = dayNumber(day);
    const read = new Set([today]);
    for (const length of RANGE_LENGTHS) {
      const { to } = comparison(rangeAt(length, day), now, "UTC");
      read.add(dayNumber(to) + 1);
    }
    // What is usual up to this hour reads the site's hours of these: the same weekdays, and the same
    // day of each month of the range (R534).
    const usual = new Set(
      rangeAt("12m", day).buckets.map((month) => dayNumber(sameDayIn(month.to, day))),
    );
    for (let back = 7; back <= DAYS_BACK; back += 7) usual.add(today - back);
    for (let d = today - DAYS; d <= today; d++) {
      let total = 0;
      for (let p = 1; p <= LARGE_PAGES; p++) {
        const visits = 1 + ((Math.floor(4_000 / p) + d) % 40);
        total += visits;
        count.run(1, d, p, visits + 1, visits);
        if (read.has(d)) byHour(1, d, p, visits + 1, visits);
      }
      count.run(0, d, 0, total + LARGE_PAGES, total);
      count.run(COUNTRY, d, 1, total + LARGE_PAGES, total);
      if (read.has(d) || usual.has(d)) byHour(0, d, 0, total + LARGE_PAGES, total);
      if (read.has(d)) {
        byHour(COUNTRY, d, 1, total + LARGE_PAGES, total);
      }
      count.run(4, d, 1, total, total);
      let typed = total;
      for (const [dimension, names] of VALUES) {
        for (let n = 1; n <= names; n++) {
          const visits = 1 + ((Math.floor(1_000 / n) + d) % 10);
          if (dimension === REFERRER) typed -= visits;
          count.run(dimension, d, n, visits, visits);
          if (read.has(d)) byHour(dimension, d, n, visits, visits);
        }
      }
      count.run(REFERRER, d, NO_REFERRER, typed, typed);
      if (read.has(d) || usual.has(d)) byHour(REFERRER, d, NO_REFERRER, typed, typed);
      pairs(d, read.has(d));
    }
    const mark = db.prepare("INSERT INTO marks (site_id, day, text) VALUES (1, ?, ?)");
    for (let i = 0; i < MAX_MARKS; i++) mark.run(today - i, "x".repeat(MAX_MARK_TEXT));
    mark.finalize();
    name.finalize();
    count.finalize();
    pair.finalize();
    hourPair.finalize();
    hour.finalize();
  })();
  db.close(false);
}
