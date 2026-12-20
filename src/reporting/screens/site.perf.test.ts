// R47 for the site screen at its heaviest: 2,000 pages a day for two years (this range and the
// one before), read on 12 months. The first read sums every past month (cold); the rest find them
// in the month cache (warm). Both times are reported; they gate only where CI is set, since a busy
// machine is no measure.

import { Database } from "bun:sqlite";
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createLogger } from "../../errors/logger";
import { createHealth } from "../../health/health";
import { openStore, type Store } from "../../store";
import { dayNumber } from "../../store/days";
import { createDashboard } from "../server";

const DAY = 86_400_000;
const NOW = Date.UTC(2026, 11, 18, 14, 5);
const PAGES = 2_000;
const DAYS = 2 * 366;
const RUNS = 20;
/** R47: every page within 300 ms at p95. */
const BUDGET_MS = 300;

let dir: string;
let store: Store;

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), "vigia-site-perf-"));
  const file = join(dir, "store.db");
  openStore(file, { timeZone: "UTC" }).close();
  // Written straight into the tables: going through hits would take minutes for 1.5M rows.
  const db = new Database(file);
  db.transaction(() => {
    db.run("INSERT INTO sites (id, host, added_at, last_hit_at) VALUES (1, ?, ?, ?)", [
      "example.com",
      NOW - 3 * 366 * DAY,
      NOW - 60_000,
    ]);
    const name = db.prepare("INSERT INTO names (id, value) VALUES (?, ?)");
    for (let p = 1; p <= PAGES; p++) name.run(p, `/docs/page-${p}`);
    const count = db.prepare(
      "INSERT INTO day_counters (site_id, dimension, day, name_id, page_views, visits) VALUES (1, ?, ?, ?, ?, ?)",
    );
    const today = dayNumber(new Date(NOW).toISOString().slice(0, 10));
    for (let d = today - DAYS; d <= today; d++) {
      let total = 0;
      for (let p = 1; p <= PAGES; p++) {
        const visits = 1 + ((Math.floor(4_000 / p) + d) % 40);
        total += visits;
        count.run(1, d, p, visits + 1, visits);
      }
      count.run(0, d, 0, total + PAGES, total);
      count.run(4, d, 1, total, total);
    }
    name.finalize();
    count.finalize();
  })();
  db.close(false);
  store = openStore(file, { timeZone: "UTC" });
}, 120_000);

afterAll(() => {
  store.close();
  if (process.env.VIGIA_KEEP_PERF_STORE) {
    console.log(join(dir, "store.db"));
    return;
  }
  rmSync(dir, { recursive: true, force: true });
});

describe("site screen timing", () => {
  test("R47: the 12-month site screen of a site with 2,000 pages a day renders within 300 ms at p95", async () => {
    const log = createLogger({ write: () => {}, now: () => new Date(NOW) });
    const health = createHealth(
      { storeReachable: () => true, lastHitAt: () => NOW, dropsToday: () => ({}) },
      log,
    );
    const handle = createDashboard({
      store,
      timeZone: "UTC",
      now: () => NOW,
      health,
      log,
      ingestOrigin: "https://count.example.com",
    });
    let body = "";
    const read = async () => {
      const start = performance.now();
      const answer = await handle(
        new Request("http://127.0.0.1/sites/example.com?r=12m", { headers: { host: "127.0.0.1" } }),
      );
      body = await answer.text();
      return performance.now() - start;
    };
    const cold = await read();
    const times: number[] = [];
    for (let i = 0; i < RUNS; i++) times.push(await read());
    times.sort((a, b) => a - b);
    const p95 = times[Math.ceil(RUNS * 0.95) - 1] ?? Number.POSITIVE_INFINITY;
    console.log(
      `R47 site screen, 12 months, ${PAGES} pages a day: cold ${cold.toFixed(0)} ms, warm p95 ${p95.toFixed(0)} ms`,
    );
    expect(body).toContain("Show more (94)");
    if (process.env.CI) {
      expect(cold).toBeLessThan(BUDGET_MS);
      expect(p95).toBeLessThan(BUDGET_MS);
    }
  }, 120_000);
});
