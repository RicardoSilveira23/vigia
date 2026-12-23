// The site screen at its heaviest, for R47: one site with 2,000 pages a day for two years (this
// range and the one before, on 12 months), written straight into the tables of a new store file,
// since going through hits would take minutes for 1.5M rows. Shared by the timing test and
// `bun run perf`. Hourly rows are written only for the days a change reads by the hour (R403): today
// and the matching day of each range. Page sources are as many as a day may hold (R412), most of them
// on one page: by day only, since no screen reads them by the hour yet.

import { Database } from "bun:sqlite";
import { PAIR_LIMIT } from "../src/ingest/rules/drop";
import { comparison, RANGE_LENGTHS, rangeAt, todayIn } from "../src/reporting/dates";
import { openStore } from "../src/store";
import { dayNumber } from "../src/store/days";

const DAY = 86_400_000;
export const LARGE_SITE = "example.com";
export const LARGE_PAGES = 2_000;
const DAYS = 2 * 366;
/** The names one page is paired with a day, by the number of the kind: referrer, campaign, country. */
const PAIR_NAMES = [
  [2, 500],
  [3, 100],
  [7, 200],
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
    const count = db.prepare(
      "INSERT INTO day_counters (site_id, dimension, day, name_id, page_views, visits) VALUES (1, ?, ?, ?, ?, ?)",
    );
    const hour = db.prepare(
      "INSERT INTO hour_counters (site_id, dimension, hour, name_id, page_views, visits) VALUES (1, ?, ?, ?, ?, ?)",
    );
    const pair = db.prepare(
      "INSERT INTO day_pairs (site_id, kind, day, page_id, name_id, page_views, visits) VALUES (1, ?, ?, ?, ?, 2, 1)",
    );
    /** Page 1 with every name of a kind, then a page each up to the day's limit; ids as in `names`. */
    const pairs = (d: number) => {
      for (const [kind, names] of PAIR_NAMES) {
        for (let n = 1; n <= names; n++) pair.run(kind, d, 1, n);
        for (let p = 2; p <= PAIR_LIMIT - names + 1; p++) pair.run(kind, d, p, 1 + (p % names));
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
    for (let d = today - DAYS; d <= today; d++) {
      let total = 0;
      for (let p = 1; p <= LARGE_PAGES; p++) {
        const visits = 1 + ((Math.floor(4_000 / p) + d) % 40);
        total += visits;
        count.run(1, d, p, visits + 1, visits);
        if (read.has(d)) byHour(1, d, p, visits + 1, visits);
      }
      count.run(0, d, 0, total + LARGE_PAGES, total);
      if (read.has(d)) byHour(0, d, 0, total + LARGE_PAGES, total);
      count.run(4, d, 1, total, total);
      pairs(d);
    }
    name.finalize();
    count.finalize();
    pair.finalize();
    hour.finalize();
  })();
  db.close(false);
}
