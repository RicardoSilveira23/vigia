// R47 for the site screen at its heaviest: 2,000 pages a day for two years (this range and the
// one before), read on 12 months. The first read sums every past month (cold); the rest find them
// in the month cache (warm). Both times are reported only: `bun run perf --gate` (the CI perf job)
// is the gate, since a busy machine is no measure.

import { Database } from "bun:sqlite";
import { afterAll, beforeAll, describe, expect, spyOn, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { brotliCompressSync, constants } from "node:zlib";
import { LARGE_PAGES, LARGE_SITE, seedLargeSite } from "../../../scripts/seed-large";
import { createLogger } from "../../errors/logger";
import { createHealth } from "../../health/health";
import { openStore, type Store } from "../../store";
import { dayNumber } from "../../store/days";
import { createDashboard } from "../server";

const NOW = Date.UTC(2026, 11, 18, 14, 5);
const RUNS = 20;

let dir: string;
let store: Store;

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), "vigia-site-perf-"));
  const file = join(dir, "store.db");
  seedLargeSite(file, NOW);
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

function dashboard() {
  const log = createLogger({ write: () => {}, now: () => new Date(NOW) });
  const health = createHealth(
    { storeReachable: () => true, lastHitAt: () => NOW, dropsToday: () => ({}) },
    log,
  );
  return createDashboard({
    ...{ store, timeZone: "UTC", now: () => NOW, health, log },
    ingestOrigin: "https://count.example.com",
  });
}

describe("site screen timing", () => {
  test("R47: one page's days are found in the key, not among every page of the site", () => {
    const range = { siteId: 1, from: "2024-12-20", to: "2026-12-18" };
    const only = { dimension: "page", name: "/docs/page-7" } as const;
    const db = new Database(join(dir, "store.db"), { readonly: true });
    const scan = db.query(
      `SELECT date(day * 86400, 'unixepoch') AS day, page_views AS pageViews, visits FROM day_counters
       WHERE site_id = 1 AND dimension = 1 AND day BETWEEN ? AND ? AND name_id = 7 ORDER BY day`,
    );
    const asked = spyOn(Database.prototype, "query");
    const days = store.days(range, only);
    const sql = String(asked.mock.calls.at(-1)?.[0]);
    asked.mockRestore();
    expect(days.length).toBe(729);
    expect(days).toEqual(scan.all(dayNumber(range.from), dayNumber(range.to)) as typeof days);
    // The plan, not a time: a busy machine is no measure.
    const plan = db.query(`EXPLAIN QUERY PLAN ${sql}`);
    const steps = (plan.all(1, 2, 1, 1, 7) as { detail: string }[]).map((s) => s.detail).join("\n");
    expect(steps).toContain("day=? AND name_id=?");
    scan.finalize();
    plan.finalize();
    db.close();
  });

  test("R47: the 12-month site screen of a site with 2,000 pages a day renders whole, its p95 reported against 300 ms", async () => {
    const handle = dashboard();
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
      `R47 site screen, 12 months, ${LARGE_PAGES} pages a day: cold ${cold.toFixed(0)} ms, warm p95 ${p95.toFixed(0)} ms (limit 300 ms, reported)`,
    );
    // Of all the pages read, the first 6 are drawn (R540).
    expect(body.match(/class="page-row"/g)).toHaveLength(6);
    // Up to the notes, which have icons in each row, paths are the icons and flags: no row has a graph.
    const [above = ""] = body.split('data-part="notes"');
    expect(above).toContain('data-part="country"');
    expect(above.match(/<path/g)?.length ?? 0).toBeLessThan(100);
  }, 120_000);

  test("R537: the figures of every day add at most 40 KB, compressed, to a page of any length of range", async () => {
    const handle = dashboard();
    const size = (page: string) =>
      brotliCompressSync(page, { params: { [constants.BROTLI_PARAM_QUALITY]: 5 } }).length;
    const daily = / data-(?:days|whole|usual|so-far|new|short)="[^"]*"/g;
    let most = { path: "", added: 0 };
    for (const path of ["/", "/sources", "/pages", `/sites/${LARGE_SITE}/pages/docs/page-1`])
      for (const range of ["7d", "30d", "12m"]) {
        const headers = { host: "127.0.0.1" };
        const url = `http://127.0.0.1${path}?r=${range}`;
        const page = await (await handle(new Request(url, { headers }))).text();
        expect(page.match(daily)?.length ?? 0, url).toBeGreaterThan(10);
        const added = size(page) - size(page.replace(daily, ""));
        if (added > most.added) most = { path: `${path}?r=${range}`, added };
      }
    console.log(`R537: at most ${most.added} bytes, on ${most.path}`);
    expect(most.added).toBeLessThan(40 * 1024);
  }, 120_000);
});
