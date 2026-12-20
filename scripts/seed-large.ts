// The site screen at its heaviest, for R47: one site with 2,000 pages a day for two years (this
// range and the one before, on 12 months), written straight into the tables of a new store file,
// since going through hits would take minutes for 1.5M rows. Shared by the timing test and
// `bun run perf`.

import { Database } from "bun:sqlite";
import { openStore } from "../src/store";
import { dayNumber } from "../src/store/days";

const DAY = 86_400_000;
export const LARGE_SITE = "example.com";
export const LARGE_PAGES = 2_000;
const DAYS = 2 * 366;

/** Creates the store at `file` and fills it; `now` is the end of the counted days. */
export function seedLargeSite(file: string, now: number): void {
  openStore(file, { timeZone: "UTC" }).close();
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
    const today = dayNumber(new Date(now).toISOString().slice(0, 10));
    for (let d = today - DAYS; d <= today; d++) {
      let total = 0;
      for (let p = 1; p <= LARGE_PAGES; p++) {
        const visits = 1 + ((Math.floor(4_000 / p) + d) % 40);
        total += visits;
        count.run(1, d, p, visits + 1, visits);
      }
      count.run(0, d, 0, total + LARGE_PAGES, total);
      count.run(4, d, 1, total, total);
    }
    name.finalize();
    count.finalize();
  })();
  db.close(false);
}
