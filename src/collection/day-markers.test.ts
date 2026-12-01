import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BROWSER_DATASETS } from "./browser";
import { DAILY_DATASETS } from "./daily";
import { type Dataset, runDatasets } from "./datasets";
import { FakeClock } from "./fakes";
import { SECURITY_DATASETS } from "./security";
import { openStore, type Store } from "./store";
import {
  browserConfig,
  type CloudflareOptions,
  fakeCloudflare,
  TAG,
  testClient,
} from "./test-support";

// The breakdown read of the dashboard sums the stored day totals and takes a day's rows to add up
// to its total: these tests hold the collectors to that.

let dir = "";
let store: Store;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "vigia-markers-"));
  store = openStore(dir);
});

afterEach(() => {
  store.close();
  rmSync(dir, { recursive: true, force: true });
});

async function collect(datasets: readonly Dataset[], options: CloudflareOptions) {
  const clock = new FakeClock();
  const config = browserConfig(dir, [TAG]);
  const client = testClient(config, clock, fakeCloudflare(options).fetch);
  // A browser run may spend its query budget and continue the backfill on the next run.
  for (let i = 0; i < 8; i++) {
    await runDatasets(datasets, { client, store, clock, config });
    const last = store.readRunLog().slice(-datasets.length);
    if (!last.some((e) => e.reason?.includes("backfill continues"))) break;
  }
}

/** Every marker's total against the sum of its rows (other row included), and every row's marker. */
function mismatches(breakdowns: readonly string[]) {
  const { rows, days } = store.readDaily();
  const sums = new Map<string, number>();
  for (const r of rows) {
    const key = `${r.breakdown}|${r.site}|${r.day}`;
    sums.set(key, (sums.get(key) ?? 0) + r.requests);
  }
  const markers = new Set(days.map((d) => `${d.breakdown}|${d.site}|${d.day}`));
  const checked = days.filter((d) => breakdowns.includes(d.breakdown));
  return {
    checked: checked.length,
    wrongTotals: checked
      .filter((d) => d.total !== (sums.get(`${d.breakdown}|${d.site}|${d.day}`) ?? 0))
      .map((d) => `${d.breakdown} ${d.site} ${d.day}`),
    withoutMarker: [...sums.keys()].filter((key) => !markers.has(key)),
    others: rows.filter((r) => breakdowns.includes(r.breakdown) && r.other).length,
  };
}

describe("day markers and their rows", () => {
  test("R5: each edge breakdown's day total is its values plus its other row, and every row has a marker", async () => {
    await collect(DAILY_DATASETS, { daily: { distinct: 250 } });
    const breakdowns = [
      "path",
      "country",
      "status",
      "cache",
      "user_agent",
      "path_404",
      "path_5xx",
      "device_type",
      "browser_family",
    ];
    const result = mismatches(breakdowns);
    expect(result.checked).toBeGreaterThan(0);
    expect(result.others).toBeGreaterThan(0);
    expect(result.wrongTotals).toEqual([]);
    expect(result.withoutMarker).toEqual([]);
  });

  test("R7: each security path day's total is its rows plus its other row, and every row has a marker", async () => {
    await collect(SECURITY_DATASETS, { security: { paths: 250 } });
    const result = mismatches(["security_path"]);
    expect(result.checked).toBeGreaterThan(0);
    expect(result.wrongTotals).toEqual([]);
    expect(result.withoutMarker).toEqual([]);
  });

  test("R8: each browser breakdown's day total is its values plus its other row, and every row has a marker", async () => {
    await collect(BROWSER_DATASETS, { browser: { distinct: 250 } });
    const result = mismatches(["browser_path", "browser_referrer", "browser_country"]);
    expect(result.checked).toBeGreaterThan(0);
    expect(result.others).toBeGreaterThan(0);
    expect(result.wrongTotals).toEqual([]);
    expect(result.withoutMarker).toEqual([]);
  });
});
