// R47 for the site screen at its heaviest: 2,000 pages a day for two years (this range and the
// one before), read on 12 months. The time is reported; it gates only where CI is set, since a
// busy machine is no measure.

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createLogger } from "../../errors/logger";
import { createHealth } from "../../health/health";
import { openStore, type Store } from "../../store";
import { LARGE_PAGES, seedLargeSite } from "../seed-large";
import { createDashboard } from "../server";

const NOW = Date.UTC(2026, 11, 18, 14, 5);
const RUNS = 20;
/** R47: every page within 300 ms at p95. */
const BUDGET_MS = 300;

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
    const times: number[] = [];
    let body = "";
    for (let i = 0; i < RUNS; i++) {
      const start = performance.now();
      const answer = await handle(
        new Request("http://127.0.0.1/sites/example.com?r=12m", { headers: { host: "127.0.0.1" } }),
      );
      body = await answer.text();
      times.push(performance.now() - start);
    }
    times.sort((a, b) => a - b);
    const p95 = times[Math.ceil(RUNS * 0.95) - 1] ?? Number.POSITIVE_INFINITY;
    console.log(`R47 site screen, 12 months, ${LARGE_PAGES} pages a day: p95 ${p95.toFixed(0)} ms`);
    expect(body).toContain("Show more (94)");
    if (process.env.CI) expect(p95).toBeLessThan(BUDGET_MS);
  }, 120_000);
});
