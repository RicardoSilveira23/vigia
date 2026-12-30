import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { comparison, rangeAt } from "../src/reporting/dates";
import { DIMENSIONS, type Figures, HOUR_MS, openStore, type Store } from "../src/store";
import { LARGE_SITES, LARGE_SITES_PAGES, seedLargeSites } from "./seed-large";

const NOW = Date.UTC(2026, 11, 18, 14, 5);
const TODAY = "2026-12-18";

let dir: string;
let store: Store;

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), "vigia-seed-large-"));
  const file = join(dir, "store.db");
  seedLargeSites(file, NOW);
  store = openStore(file, { timeZone: "UTC" });
}, 60_000);

afterAll(() => {
  store.close();
  rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});

const sum = (rows: readonly Figures[]) => ({
  visits: rows.reduce((all, row) => all + row.visits, 0),
  pageViews: rows.reduce((all, row) => all + row.pageViews, 0),
});

test("R47: each of the several large sites counts many names on every day that 30 days read", () => {
  const { from } = rangeAt("30d", TODAY, 1);
  const sites = store.sites();
  expect(sites.map((site) => site.host).sort()).toEqual([...LARGE_SITES].sort());
  const names = { page: new Set<string>(), referrer: new Set<string>() };
  for (const { id: siteId } of sites) {
    expect(store.days({ siteId, from, to: TODAY })).toHaveLength(60);
    for (const day of [from, TODAY]) {
      const span = { siteId, from: day, to: day };
      expect(store.dayBreakdown(span, "page")).toHaveLength(LARGE_SITES_PAGES);
      expect(store.dayBreakdown(span, "referrer")).toHaveLength(300);
      expect(store.dayBreakdown(span, "campaign")).toHaveLength(51);
      for (const dimension of ["page", "referrer"] as const)
        for (const { name } of store.dayBreakdown(span, dimension)) names[dimension].add(name);
    }
  }
  // Partly the same names on every site.
  expect(names.page.size).toBe(500 + sites.length * 500);
  expect(names.referrer.size).toBe(201 + sites.length * 99);
});

test("I9: every dimension of the several large sites adds up to the visits, by day and by hour", () => {
  const midnight = Date.UTC(2026, 11, 18);
  const compared = (["7d", "30d"] as const).map((r) => comparison(rangeAt(r, TODAY), NOW, "UTC"));
  for (const { id: siteId } of store.sites()) {
    const all = sum(store.days({ siteId, from: TODAY, to: TODAY }));
    const hours = { siteId, from: midnight, to: midnight + 23 * HOUR_MS };
    expect(sum(store.hours(hours))).toEqual(all);
    for (const dimension of DIMENSIONS) {
      const rows = store.dayBreakdown({ siteId, from: TODAY, to: TODAY }, dimension);
      expect(rows.every((row) => row.visits > 0)).toBe(true);
      expect(sum(rows)).toEqual(all);
      expect(sum(store.hourBreakdown(hours, dimension))).toEqual(all);
      // The hours a change reads of the day before each range (R403).
      for (const span of compared) {
        expect(span.hours).not.toBeNull();
        if (span.hours === null) continue;
        expect(store.hourBreakdown({ siteId, ...span.hours }, dimension)).not.toBeEmpty();
      }
    }
  }
});
