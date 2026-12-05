import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type Dataset, runDatasets } from "./datasets";
import { FakeClock } from "./fakes";
import { CACHE_QUERY, hourlyTotals, PAGE_VIEWS_QUERY, TOTALS_QUERY } from "./hourly";
import { type HourlyRow, hourIso, openStore, type Store } from "./store";
import {
  type CloudflareOptions,
  fakeCloudflare,
  SITES,
  testClient,
  testConfig,
  traffic,
} from "./test-support";
import { HOUR_MS } from "./window";

const NOW = Date.parse("2024-01-15T12:00:00Z"); // the fake clock's time
const squash = (text: string) => text.replace(/\s+/g, " ").trim();
const FIXTURES = join(import.meta.dir, "../../tests/fixtures/cloudflare");

let dir = "";
let store: Store;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "vigia-hourly-"));
  store = openStore(dir);
});

afterEach(() => {
  store.close();
  rmSync(dir, { recursive: true, force: true });
});

function setup(options: CloudflareOptions = {}) {
  const clock = new FakeClock();
  const config = testConfig(dir);
  const cloudflare = fakeCloudflare(options);
  const client = testClient(config, clock, cloudflare.fetch);
  const run = (datasets: readonly Dataset[] = [hourlyTotals]) =>
    runDatasets(datasets, { client, store, clock, config });
  return { run, calls: cloudflare.calls, clock };
}

function expected(fromMs: number, toMs: number): HourlyRow[] {
  const rows: HourlyRow[] = [];
  for (const site of [...SITES].sort()) {
    for (let h = fromMs; h < toMs; h += HOUR_MS) {
      const t = traffic(site, h);
      rows.push({ site, hour: hourIso(new Date(h)), ...t });
    }
  }
  return rows;
}

/** Stores zero rows for every hour in the period, as if an earlier run had fetched them. */
function prefill(fromMs: number, toMs: number): void {
  store.writeHourly(
    expected(fromMs, toMs).map((r) => ({ ...r, requests: 0 })),
    undefined,
  );
}

describe("hourly totals", () => {
  test("R3: the totals and page view queries are the probed ones, narrowed to the hosts", () => {
    const read = (name: string) => readFileSync(join(FIXTURES, name), "utf8");
    const narrowed = (text: string) =>
      squash(text)
        .replace(", $end: Time)", ", $end: Time, $hosts: [string!])")
        .replace(
          'requestSource: "eyeball"',
          'requestSource: "eyeball" clientRequestHTTPHost_in: $hosts',
        )
        .replace(/ avg \{ sampleInterval \}/, "");
    expect(squash(TOTALS_QUERY)).toBe(narrowed(read("http-hourly.graphql")));
    expect(squash(PAGE_VIEWS_QUERY)).toBe(narrowed(read("http-hourly-pageviews.graphql")));
    expect(CACHE_QUERY).toContain("datetimeHour");
    expect(CACHE_QUERY).toContain("cacheStatus");
  });

  test("R3: every query carries exactly the configured hosts and asks for eyeballs only", async () => {
    const { run, calls } = setup();
    await run();
    expect(calls.length).toBeGreaterThan(0);
    for (const call of calls) {
      expect(call.hosts).toEqual([...SITES]);
      expect(call.query).toContain('requestSource: "eyeball"');
      expect(call.query).toContain("clientRequestHTTPHost_in: $hosts");
    }
  });

  test("R3: 48 hours and 2 sites yield one row per site and completed hour", async () => {
    // The store holds everything up to 48 hours before now, so only the last two days are new.
    const from = NOW - 48 * HOUR_MS;
    prefill(Date.parse("2023-12-15T13:00:00Z"), from);
    const { run } = setup({ ignoreHostFilter: true });
    const outcomes = await run();
    expect(outcomes).toEqual([{ dataset: "hourly_totals", result: { ok: true } }]);

    const stored = store.readHourly().filter((r) => Date.parse(r.hour) >= from);
    expect(stored).toEqual(expected(from, NOW));
    // Hours without traffic are stored as zero rows; the unconfigured host is ignored.
    expect(stored.some((r) => r.requests === 0)).toBe(true);
    expect(stored.every((r) => SITES.includes(r.site as (typeof SITES)[number]))).toBe(true);
  });

  test("R3: a page view, a visit, bytes and a cached request are told apart from requests", async () => {
    prefill(Date.parse("2023-12-15T13:00:00Z"), NOW - 48 * HOUR_MS);
    await setup({ ignoreHostFilter: true }).run();
    const row = store.readHourly().find((r) => r.requests > 0);
    expect(row).toBeDefined();
    if (row === undefined) return;
    const t = traffic(row.site, Date.parse(row.hour));
    expect([row.pageViews, row.visits, row.bytes, row.cachedRequests]).toEqual([
      t.pageViews,
      t.visits,
      t.bytes,
      t.cachedRequests,
    ]);
    expect(row.pageViews).toBeLessThan(row.requests);
  });

  test("R3: the current, incomplete hour is never stored", async () => {
    await setup().run();
    const last = store.readHourly().map((r) => Date.parse(r.hour));
    expect(Math.max(...last)).toBe(NOW - HOUR_MS);
  });

  test("R11: a store missing 3 days is filled in one run", async () => {
    const missingFrom = Date.parse("2024-01-11T00:00:00Z");
    prefill(Date.parse("2023-12-15T13:00:00Z"), missingFrom);
    const { run, calls } = setup();
    await run();
    expect(store.readHourly().filter((r) => Date.parse(r.hour) >= missingFrom)).toEqual(
      expected(missingFrom, NOW),
    );
    const days = new Set(calls.map((c) => c.start.slice(0, 10)));
    expect([...days].sort()).toEqual([
      "2024-01-11",
      "2024-01-12",
      "2024-01-13",
      "2024-01-14",
      "2024-01-15",
    ]);
  });

  test("R11: hours older than the limit from discovery are not requested", async () => {
    const { run, calls } = setup();
    await run();
    // The zone fixture allows 31 days back from now; the first whole hour after that is stored.
    const oldest = Date.parse("2023-12-15T13:00:00Z");
    expect(calls.length).toBeGreaterThan(0);
    for (const call of calls) expect(Date.parse(call.start)).toBeGreaterThanOrEqual(oldest);
    expect(Math.min(...store.readHourly().map((r) => Date.parse(r.hour)))).toBe(oldest);
  });

  test("R12: two runs over the same data leave identical rows", async () => {
    const { run } = setup();
    await run();
    const first = store.readHourly();
    expect(first.length).toBeGreaterThan(0);
    await run();
    expect(store.readHourly()).toEqual(first);
    expect(store.readRunLog()).toHaveLength(2);
  });

  test("R12: the current and previous day are fetched again and replaced", async () => {
    const { run, calls } = setup();
    await run();
    const before = calls.length;
    // Corrupt a row of yesterday; the next run puts Cloudflare's figures back.
    const [row] = expected(NOW - 30 * HOUR_MS, NOW - 29 * HOUR_MS);
    if (row === undefined) throw new Error("no row");
    store.writeHourly([{ ...row, requests: 999_999 }], undefined);
    await run();
    expect(store.readHourly().filter((r) => r.requests === 999_999)).toHaveLength(0);
    const refetched = new Set(calls.slice(before).map((c) => c.start.slice(0, 10)));
    expect([...refetched].sort()).toEqual(["2024-01-14", "2024-01-15"]);
  });

  test("R16: one failing chunk means no rows are written for the dataset that run", async () => {
    const { run } = setup({ failStart: "2024-01-14T00:00:00.000Z" });
    const outcomes = await run();
    expect(store.readHourly()).toEqual([]);
    const result = outcomes[0]?.result;
    expect(result?.ok).toBe(false);
    const log = store.readRunLog();
    expect(log).toHaveLength(1);
    expect(log[0]?.outcome).toBe("failed");
    expect(log[0]?.reason).toContain("HTTP 401");
    expect(log[0]?.reason).not.toContain("token-marker");
  });

  test("R16: an answer as long as the query limit is treated as truncated, not as data", async () => {
    const { run } = setup({ groupsPerAnswer: 10_000 });
    const outcomes = await run();
    expect(store.readHourly()).toEqual([]);
    expect(outcomes[0]?.result.ok).toBe(false);
    expect(store.readRunLog()[0]?.reason).toStartWith("V210 ");
    expect(store.readRunLog()[0]?.reason).toContain("10000");
  });
});

describe("run log", () => {
  const ok: Dataset = { name: "fine", run: async () => ({ ok: true }) };
  const refuses: Dataset = { name: "refuses", run: async () => ({ ok: false, reason: "no good" }) };
  const throws: Dataset = {
    name: "throws",
    run: async () => {
      throw new Error("secret-detail-in-message");
    },
  };

  test("R17: success and failure each produce one row per dataset with start, end, outcome, reason", async () => {
    const { run } = setup();
    await run([ok, refuses, throws]);
    const log = store.readRunLog();
    expect(log.map((e) => [e.dataset, e.outcome])).toEqual([
      ["fine", "ok"],
      ["refuses", "failed"],
      ["throws", "failed"],
    ]);
    expect(log[0]?.reason).toBeNull();
    expect(log[1]?.reason).toBe("no good");
    expect(log[2]?.reason).toBe("V217 unexpected error (Error)");
    for (const entry of log) {
      expect(Number.isNaN(Date.parse(entry.startedAt))).toBe(false);
      expect(Date.parse(entry.endedAt)).toBeGreaterThanOrEqual(Date.parse(entry.startedAt));
    }
  });

  test("R17: a failing dataset does not stop the ones after it", async () => {
    const { run } = setup();
    const outcomes = await run([throws, hourlyTotals]);
    expect(outcomes.map((o) => o.result.ok)).toEqual([false, true]);
    expect(store.readHourly().length).toBeGreaterThan(0);
  });
});

describe("window and limits", () => {
  const BOUND_MS = 31 * 24 * HOUR_MS - 15 * 60 * 1000;

  for (const [label, advanceMs] of [
    ["12:30", 30 * 60 * 1000],
    ["12:59:59", 59 * 60 * 1000 + 59 * 1000],
  ] as const) {
    test(`R11: no chunk starts before now minus the limit plus 15 minutes (clock at ${label})`, async () => {
      const { run, calls, clock } = setup();
      await clock.sleep(advanceMs);
      const now = clock.now().getTime();
      const bound = Math.ceil((now - BOUND_MS) / HOUR_MS) * HOUR_MS;
      await run();
      expect(calls.length).toBeGreaterThan(0);
      for (const call of calls) expect(Date.parse(call.start)).toBeGreaterThanOrEqual(bound);
      expect(Math.min(...store.readHourly().map((r) => Date.parse(r.hour)))).toBe(bound);
    });
  }

  test("R17: a dataset the zone reports as disabled is logged as failed with a reason, no rows", async () => {
    const { run, calls } = setup({ limits: { enabled: false } });
    const outcomes = await run();
    expect(outcomes[0]?.result.ok).toBe(false);
    const log = store.readRunLog();
    expect(log).toHaveLength(1);
    expect(log[0]?.outcome).toBe("failed");
    expect(log[0]?.reason).toContain("disabled");
    expect(store.readHourly()).toEqual([]);
    expect(calls).toEqual([]);
  });

  test("R17: a dataset that reaches back no time is logged as failed with a reason, no rows", async () => {
    const { run, calls } = setup({ limits: { notOlderThan: 0 } });
    await run();
    const log = store.readRunLog();
    expect(log[0]?.outcome).toBe("failed");
    expect(log[0]?.reason).toContain("no history");
    expect(store.readHourly()).toEqual([]);
    expect(calls).toEqual([]);
  });

  test("R17: a window with no completed hour is a failure, not an empty success", async () => {
    const { run } = setup({ limits: { notOlderThan: 600 } });
    await run();
    const log = store.readRunLog();
    expect(log[0]?.outcome).toBe("failed");
    expect(log[0]?.reason).toStartWith("V213 nothing to fetch");
  });

  test("R21: stored rows of an older day are never changed, only missing hours are added", async () => {
    const day = Date.parse("2024-01-10T00:00:00Z");
    const stored = expected(day, day + 24 * HOUR_MS)
      .filter((r) => r.hour !== "2024-01-10T05:00:00Z")
      .map((r) => ({ ...r, requests: 777 }));
    store.writeHourly(stored, undefined);
    await setup().run();
    const after = store.readHourly().filter((r) => r.hour.startsWith("2024-01-10"));
    expect(after.filter((r) => r.requests === 777)).toHaveLength(stored.length);
    for (const row of stored) expect(after).toContainEqual(row);
    expect(after.filter((r) => r.hour === "2024-01-10T05:00:00Z")).toHaveLength(2);
  });
});
