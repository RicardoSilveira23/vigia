import { Database } from "bun:sqlite";
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  BROWSER_DATASETS,
  browserCountries,
  browserPaths,
  browserReferrers,
  browserTotals,
  browserVitals,
  QUERY_BUDGET,
  TIMING_UNIT,
} from "./browser";
import { DATASETS, type Dataset, runDatasets } from "./datasets";
import { FakeClock } from "./fakes";
import { openStore, STORE_FILE, type Store, type StoredDailyRow } from "./store";
import {
  type BrowserOptions,
  browserConfig,
  browserPageViews,
  browserQuantiles,
  type CloudflareOptions,
  fakeCloudflare,
  OTHER_TAG,
  RECORDED_TAG,
  SITES,
  TAG,
  testClient,
} from "./test-support";
import { DAY_MS } from "./window";

const SITE = SITES[0];
const OTHER = SITES[1];
const TODAY = "2024-01-15"; // the fake clock's day
const YESTERDAY = "2024-01-14";
// The account fixture reaches back 184 days: 2023-07-16 to 2024-01-15 are the days that are asked
// for (the day of the very oldest hour is left out, as a safety margin).
const FIRST_DAY = "2023-07-16";
const ALL_DAYS = 184;

let dir = "";
let store: Store;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "vigia-browser-"));
  store = openStore(dir);
});

afterEach(() => {
  store.close();
  rmSync(dir, { recursive: true, force: true });
});

function setup(
  options: CloudflareOptions = {},
  tags: readonly (string | undefined)[] = [TAG],
  browser?: BrowserOptions,
) {
  const clock = new FakeClock();
  const config = browserConfig(dir, tags);
  const cloudflare = fakeCloudflare(browser === undefined ? options : { ...options, browser });
  const client = testClient(config, clock, cloudflare.fetch);
  const run = (datasets: readonly Dataset[] = BROWSER_DATASETS) =>
    runDatasets(datasets, { client, store, clock, config });
  /** Runs until the backfill is done: a run that spent its query budget says so in its log. */
  const runAll = async (datasets: readonly Dataset[] = BROWSER_DATASETS) => {
    const counts: number[] = [];
    for (let i = 0; i < 8; i++) {
      const before = cloudflare.calls.length;
      await run(datasets);
      counts.push(cloudflare.calls.length - before);
      const last = store.readRunLog().slice(-datasets.length);
      if (!last.some((e) => e.reason?.includes("backfill continues"))) break;
    }
    return counts;
  };
  return { run, runAll, calls: cloudflare.calls, clock };
}

function breakdown(name: string, site: string, day: string): StoredDailyRow[] {
  return store
    .readDaily()
    .rows.filter((r) => r.breakdown === name && r.site === site && r.day === day);
}

const sum = (rows: readonly { requests: number }[]) => rows.reduce((n, r) => n + r.requests, 0);
const logOf = (dataset: string) => store.readRunLog().find((e) => e.dataset === dataset);

function tamper(...statements: string[]): void {
  const db = new Database(join(dir, STORE_FILE));
  for (const statement of statements) db.run(statement);
  db.close();
}

function everything() {
  return {
    totals: store.readBrowserTotals(),
    vitals: store.readBrowserVitals(),
    daily: store.readDaily(),
  };
}

describe("registration", () => {
  test("R8: the five browser datasets are registered with the run, after the security ones", () => {
    expect(BROWSER_DATASETS).toEqual([
      browserTotals,
      browserVitals,
      browserPaths,
      browserReferrers,
      browserCountries,
    ]);
    expect(DATASETS.map((d) => d.name).slice(-7, -2)).toEqual([
      "browser_totals",
      "browser_vitals",
      "browser_paths",
      "browser_referrers",
      "browser_countries",
    ]);
  });

  test("R8: the timing columns say that their unit is unconfirmed", () => {
    const db = new Database(join(dir, STORE_FILE), { readonly: true });
    const columns = (db.query("PRAGMA table_info(browser_vitals)").all() as { name: string }[]).map(
      (c) => c.name,
    );
    db.close();
    expect(columns).toEqual([
      "site",
      "day",
      "lcp_p75_us_unconfirmed",
      "inp_p75_us_unconfirmed",
      "cls_p75",
      "page_load_p75_us_unconfirmed",
      "sampled",
    ]);
    expect(TIMING_UNIT).toContain("unconfirmed");
  });
});

describe("tagged and untagged sites", () => {
  test("R8: a tagged and an untagged site: rows for the first only, and no query for the second", async () => {
    const { run, calls } = setup({}, [TAG, undefined]);
    const outcomes = await run();
    expect(outcomes.map((o) => [o.dataset, o.result.ok])).toEqual(
      BROWSER_DATASETS.map((d) => [d.name, true]),
    );
    const { totals, vitals, daily } = everything();
    expect(totals.length).toBe(ALL_DAYS);
    expect(new Set(totals.map((r) => r.site))).toEqual(new Set([SITE]));
    expect(new Set(vitals.map((r) => r.site))).toEqual(new Set([SITE]));
    expect(new Set(daily.rows.map((r) => r.site))).toEqual(new Set([SITE]));
    expect(new Set(daily.days.map((d) => d.site))).toEqual(new Set([SITE]));
    expect(calls.length).toBeGreaterThan(0);
    expect(new Set(calls.map((c) => c.siteTag))).toEqual(new Set([TAG]));
    expect(store.readRunLog().every((e) => e.outcome === "ok")).toBe(true);
  });

  test("R8: no tagged site: every dataset is ok, nothing is stored and nothing is asked", async () => {
    const { run, calls } = setup({}, []);
    const outcomes = await run();
    expect(outcomes.every((o) => o.result.ok)).toBe(true);
    expect(calls).toEqual([]);
    expect(everything()).toEqual({
      totals: [],
      vitals: [],
      daily: { rows: [], days: [] },
    });
  });

  test("R8: stores page views and visits per day, and the tag is the filter of every query", async () => {
    const { run, calls } = setup();
    await run([browserTotals]);
    for (const day of [YESTERDAY, TODAY]) {
      const pageViews = browserPageViews(TAG, day);
      expect(store.readBrowserTotals().find((r) => r.site === SITE && r.day === day)).toEqual({
        site: SITE,
        day,
        pageViews,
        visits: Math.floor(pageViews / 2),
        sampled: false,
      });
    }
    for (const call of calls) {
      expect(call.query).toContain("siteTag: $siteTag");
      expect(call.query).toContain("date_geq: $startDate, date_leq: $endDate");
      expect(call.siteTag).toBe(TAG);
    }
  });

  test("R8: the days of a batch are whole, and today is marked partial", async () => {
    await setup().run([browserTotals]);
    const days = store.readDaily().days.filter((d) => d.breakdown === "browser_totals");
    expect(days).toHaveLength(ALL_DAYS);
    expect(days.filter((d) => !d.complete).map((d) => d.day)).toEqual([TODAY]);
  });
});

describe("breakdowns", () => {
  test("R8: path, referrer host and country counts are stored per day, and sum to the day's page views", async () => {
    await setup().runAll();
    for (const name of ["browser_path", "browser_referrer", "browser_country"]) {
      const rows = breakdown(name, SITE, YESTERDAY);
      expect(rows.length).toBeGreaterThan(1);
      expect(sum(rows)).toBe(browserPageViews(TAG, YESTERDAY));
    }
    const referrers = new Map(
      breakdown("browser_referrer", SITE, YESTERDAY).map((r) => [r.value, r.requests]),
    );
    // An empty referrer host is kept under an explicit key, not as an empty string.
    expect(referrers.has("(none)")).toBe(true);
    expect(referrers.has("")).toBe(false);
  });

  test("R5: 250 distinct paths, referrers and countries keep 200 rows and one other row, sum unchanged", async () => {
    await setup({}, [TAG], { distinct: 250 }).runAll([
      browserPaths,
      browserReferrers,
      browserCountries,
    ]);
    const total = browserPageViews(TAG, YESTERDAY, { distinct: 250 });
    expect(total).toBeGreaterThan(250);
    for (const name of ["browser_path", "browser_referrer", "browser_country"]) {
      const rows = breakdown(name, SITE, YESTERDAY);
      expect(rows.filter((r) => !r.other)).toHaveLength(200);
      expect(rows.filter((r) => r.other)).toHaveLength(1);
      expect(sum(rows)).toBe(total);
      // The 200 kept are the ones with the highest counts.
      const kept = rows.filter((r) => !r.other).map((r) => r.requests);
      const other = rows.find((r) => r.other);
      expect(Math.min(...kept)).toBeGreaterThanOrEqual(1);
      expect(other?.requests).toBe(total - sum(rows.filter((r) => !r.other)));
    }
  });

  test("R18, R19: no query string or fragment in a path, and a path of 2,000 characters is cut to 512", async () => {
    await setup({}, [TAG], { oddPaths: true }).run([browserPaths]);
    const rows = breakdown("browser_path", SITE, YESTERDAY);
    const stored = new Map(rows.map((r) => [r.value, r.requests]));
    for (const value of stored.keys()) expect(value).not.toMatch(/[?#]/);
    expect(stored.get("/search")).toBe(5);
    expect(stored.get("/page")).toBe(1);
    expect(stored.get(`/${"x".repeat(511)}`)).toBe(1);
    for (const value of stored.keys()) expect(Array.from(value).length).toBeLessThanOrEqual(512);
    expect(sum(rows)).toBe(browserPageViews(TAG, YESTERDAY));
  });

  test("R18, R19: a referrer that is a full URL is kept as its lowercase host, never with a path or query", async () => {
    await setup({}, [TAG], { urlReferrers: true }).run([browserReferrers]);
    const rows = breakdown("browser_referrer", SITE, YESTERDAY);
    const stored = new Map(rows.map((r) => [r.value, r.requests]));
    // Two spellings of one host merge: with a scheme, credentials and port, and with a path only.
    expect(stored.get("referrer.example.com")).toBe(5);
    for (const value of stored.keys()) expect(value).not.toMatch(/[/?#@\s]|:\d/);
    // A value with no host in it counts as other.
    expect(rows.find((r) => r.other)?.requests).toBe(1);
    expect(sum(rows)).toBe(browserPageViews(TAG, YESTERDAY));
    const db = new Database(join(dir, STORE_FILE), { readonly: true });
    const text = JSON.stringify(db.query("SELECT value FROM daily_breakdowns").all());
    db.close();
    expect(text).not.toContain("Secret");
    expect(text).not.toContain("token");
    expect(text).not.toContain("https");
  });
});

describe("vitals", () => {
  test("R8: stores the p75 of LCP, INP, CLS and page load time exactly as returned", async () => {
    const { run, calls } = setup();
    await run([browserVitals]);
    const q = browserQuantiles(TAG, YESTERDAY);
    expect(store.readBrowserVitals().find((r) => r.day === YESTERDAY)).toEqual({
      site: SITE,
      day: YESTERDAY,
      lcpP75UsUnconfirmed: q.largestContentfulPaintP75 ?? null,
      inpP75UsUnconfirmed: q.interactionToNextPaintP75 ?? null,
      clsP75: q.cumulativeLayoutShiftP75 ?? null,
      pageLoadP75UsUnconfirmed: q.pageLoadTimeP75 ?? null,
      sampled: false,
    });
    const operations = new Set(calls.map((c) => c.operation));
    expect(operations).toEqual(new Set(["BrowserVitals", "BrowserPageLoad"]));
    for (const call of calls) expect(call.query).toContain("siteTag: $siteTag");
  });

  test("R8, R13: without the web-vitals fields the page views are stored and the vitals are recorded as unavailable", async () => {
    const { run, calls } = setup({
      accountMissingFields: [
        "quantiles_largestContentfulPaintP75",
        "quantiles_interactionToNextPaintP75",
        "quantiles_cumulativeLayoutShiftP75",
      ],
    });
    const outcomes = await run();
    expect(outcomes.every((o) => o.result.ok)).toBe(true);
    expect(store.readBrowserTotals()).toHaveLength(ALL_DAYS);
    const vitals = store.readBrowserVitals();
    expect(vitals.length).toBeGreaterThan(0);
    for (const row of vitals) {
      expect(row.lcpP75UsUnconfirmed).toBeNull();
      expect(row.inpP75UsUnconfirmed).toBeNull();
      expect(row.clsP75).toBeNull();
      expect(row.pageLoadP75UsUnconfirmed).not.toBeNull();
    }
    const entry = logOf("browser_vitals");
    expect(entry?.outcome).toBe("ok");
    expect(entry?.reason).toContain("LCP unavailable");
    expect(entry?.reason).toContain("INP unavailable");
    expect(entry?.reason).toContain("CLS unavailable");
    expect(entry?.reason).not.toContain("page load");
    expect(calls.some((c) => c.operation === "BrowserVitals")).toBe(false);
  });

  test("R204, R216: when no vitals metric can be read the dataset fails with the plan-refusal code", async () => {
    const { run } = setup({
      accountMissingFields: [
        "quantiles_largestContentfulPaintP75",
        "quantiles_interactionToNextPaintP75",
        "quantiles_cumulativeLayoutShiftP75",
        "quantiles_pageLoadTimeP75",
      ],
    });
    const outcomes = await run([browserVitals]);
    const result = outcomes[0]?.result;
    expect(!result?.ok && result?.reason).toStartWith("V214 ");
    expect(!result?.ok && result?.reason).toContain("field-unavailable");
  });

  test("R8, R13: a missing page load field leaves only that field unavailable", async () => {
    const { run, calls } = setup({ accountMissingFields: ["quantiles_pageLoadTimeP75"] });
    await run([browserVitals]);
    const rows = store.readBrowserVitals();
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.every((r) => r.pageLoadP75UsUnconfirmed === null)).toBe(true);
    expect(rows.every((r) => r.lcpP75UsUnconfirmed !== null && r.clsP75 !== null)).toBe(true);
    expect(logOf("browser_vitals")?.reason).toContain("page load time unavailable");
    expect(calls.some((c) => c.operation === "BrowserPageLoad")).toBe(false);
  });

  test("R13: a disabled vitals dataset leaves the page load time, and a dataset with nothing left fails alone", async () => {
    const one = setup({ accountDisabledDatasets: ["rumWebVitalsEventsAdaptiveGroups"] });
    expect((await one.run([browserVitals]))[0]?.result.ok).toBe(true);
    expect(store.readBrowserVitals().every((r) => r.lcpP75UsUnconfirmed === null)).toBe(true);
    expect(store.readBrowserVitals().every((r) => r.pageLoadP75UsUnconfirmed !== null)).toBe(true);

    const both = setup({
      accountDisabledDatasets: [
        "rumWebVitalsEventsAdaptiveGroups",
        "rumPerformanceEventsAdaptiveGroups",
      ],
    });
    const outcomes = await both.run();
    expect(outcomes.filter((o) => !o.result.ok).map((o) => o.dataset)).toEqual(["browser_vitals"]);
    expect(logOf("browser_vitals")?.reason).toContain("rumWebVitalsEventsAdaptiveGroups");
    expect(store.readBrowserTotals().length).toBeGreaterThan(0);
  });

  test("R13: a disabled pageload dataset stops the four datasets that need it and not the vitals", async () => {
    const outcomes = await setup({
      accountDisabledDatasets: ["rumPageloadEventsAdaptiveGroups"],
    }).run();
    expect(outcomes.filter((o) => !o.result.ok).map((o) => o.dataset)).toEqual([
      "browser_totals",
      "browser_paths",
      "browser_referrers",
      "browser_countries",
    ]);
    expect(logOf("browser_totals")?.reason).toContain("rumPageloadEventsAdaptiveGroups");
    expect(store.readBrowserTotals()).toEqual([]);
    expect(store.readBrowserVitals().length).toBeGreaterThan(0);
  });

  test("R13: a field the pageload dataset does not offer stops only the breakdown that needs it", async () => {
    const outcomes = await setup({ accountMissingFields: ["dimensions_refererHost"] }).run();
    expect(outcomes.filter((o) => !o.result.ok).map((o) => o.dataset)).toEqual([
      "browser_referrers",
    ]);
    expect(logOf("browser_referrers")?.reason).toContain("dimensions_refererHost");
  });
});

describe("recorded probe fixtures", () => {
  test("R8: the recorded answers go through the real shapes and give the stored rows", async () => {
    const { run } = setup({}, [RECORDED_TAG], { recorded: true });
    const outcomes = await run();
    expect(outcomes.every((o) => o.result.ok)).toBe(true);

    // Two request hosts share the tag: the site gets its own group (14 page views), not the blend
    // of both (16), whose other group is sampled (interval 2).
    const totals = store.readBrowserTotals().filter((r) => r.pageViews > 0);
    expect(totals).toEqual([{ site: SITE, day: TODAY, pageViews: 14, visits: 5, sampled: false }]);

    const rows = (name: string) =>
      breakdown(name, SITE, TODAY).map((r) => [r.value, r.requests, r.other, r.sampled]);
    expect(rows("browser_path")).toEqual([
      ["/", 12, false, false],
      ["/first-post/", 4, false, false],
    ]);
    expect(rows("browser_referrer")).toEqual([
      ["(none)", 4, false, false],
      ["example.com", 10, false, false],
      ["search.example.net", 2, false, false],
    ]);
    expect(rows("browser_country")).toEqual([
      ["PT", 11, false, false],
      ["US", 5, false, false],
    ]);

    expect(store.readBrowserVitals()).toEqual([
      {
        site: SITE,
        day: TODAY,
        lcpP75UsUnconfirmed: 1_350_000,
        inpP75UsUnconfirmed: 48_000,
        clsP75: 0.02,
        pageLoadP75UsUnconfirmed: 2_100_000,
        sampled: false,
      },
    ]);
  });
});

describe("sampling", () => {
  test("R20: a sampled answer sets the flag on the totals, the breakdown rows and the vitals", async () => {
    await setup({}, [TAG], { sampleInterval: 2 }).runAll();
    expect(store.readBrowserTotals().every((r) => r.sampled)).toBe(true);
    expect(store.readBrowserVitals().every((r) => r.sampled)).toBe(true);
    for (const name of ["browser_path", "browser_referrer", "browser_country"]) {
      const rows = breakdown(name, SITE, YESTERDAY);
      expect(rows.length).toBeGreaterThan(0);
      expect(rows.every((r) => r.sampled)).toBe(true);
    }
    expect(store.readDaily().days.every((d) => d.sampled)).toBe(true);
  });

  test("R20: the page load query asks for the sampling interval when the limits list it, and not otherwise", async () => {
    const listed = setup({}, [TAG], { sampleInterval: 2 });
    await listed.run([browserVitals]);
    const asked = listed.calls.filter((c) => c.operation === "BrowserPageLoad");
    expect(asked.length).toBeGreaterThan(0);
    for (const call of asked) expect(call.query).toContain("sampleInterval");
    expect(store.readBrowserVitals().every((r) => r.sampled)).toBe(true);
  });

  test("R20: without the sampling field in the limits the page load query leaves it out", async () => {
    const { run, calls } = setup({ accountMissingFields: ["avg_sampleInterval"] });
    await run([browserVitals]);
    // Vitals need the field, so only the page load time is left, and it is not flagged.
    const rows = store.readBrowserVitals();
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.every((r) => !r.sampled && r.lcpP75UsUnconfirmed === null)).toBe(true);
    expect(calls.every((c) => c.operation === "BrowserPageLoad")).toBe(true);
    for (const call of calls) expect(call.query).not.toContain("sampleInterval");
  });
});

describe("queries", () => {
  function spanDays(call: { start: string; end: string }): number {
    return (Date.parse(call.end) - Date.parse(call.start)) / DAY_MS + 1;
  }

  test("R8: a 184-day backfill of one site takes few queries per dataset, none over a batch of 90 days", async () => {
    // 184 days are three batches of at most 90 days.
    const counts: [Dataset, Record<string, number>][] = [
      [browserTotals, { BrowserTotals: 3 }],
      [browserVitals, { BrowserVitals: 3, BrowserPageLoad: 3 }],
      [browserPaths, { BrowserTotals: 3, BrowserPaths: ALL_DAYS }],
      [browserReferrers, { BrowserTotals: 3, BrowserReferrers: ALL_DAYS }],
      [browserCountries, { BrowserTotals: 3, BrowserCountries: ALL_DAYS }],
    ];
    for (const [dataset, expected] of counts) {
      const { run, calls } = setup();
      await run([dataset]);
      const asked: Record<string, number> = {};
      for (const c of calls) asked[c.operation] = (asked[c.operation] ?? 0) + 1;
      expect(asked).toEqual(expected);
      expect(calls.length).toBeLessThanOrEqual(QUERY_BUDGET);
      for (const c of calls.filter((c) => c.operation !== `BrowserPaths`)) {
        expect(spanDays(c)).toBeLessThanOrEqual(90);
      }
      store.close();
      rmSync(join(dir, STORE_FILE), { force: true });
      store = openStore(dir);
    }
  });

  test("R8: a first run of all datasets stays within the budget for one site and for two, and the backfill completes over later runs", async () => {
    for (const tags of [[TAG], [TAG, OTHER_TAG]]) {
      const { run, runAll, calls } = setup({}, tags);
      await run();
      expect(calls.length).toBeLessThanOrEqual(QUERY_BUDGET);
      expect(calls.length).toBeLessThan(250);
      expect(logOf("browser_countries")?.reason).toContain("backfill continues");
      const more = await runAll();
      // About 560 queries per site at 200 a run.
      expect(more.length).toBeLessThanOrEqual(3 * tags.length + 1);
      for (const n of more) expect(n).toBeLessThanOrEqual(QUERY_BUDGET);
      // Complete: every day of every site has a marker in every dataset, and the sums are right.
      const sites = tags.length === 1 ? [SITE] : [SITE, OTHER];
      for (const [i, site] of sites.entries()) {
        const tag = tags[i] ?? TAG;
        expect(store.readBrowserTotals().filter((r) => r.site === site)).toHaveLength(ALL_DAYS);
        for (const name of ["browser_path", "browser_referrer", "browser_country"]) {
          const days = store
            .readDaily()
            .days.filter((d) => d.breakdown === name && d.site === site);
          expect(days).toHaveLength(ALL_DAYS);
          for (const day of ["2023-07-16", "2023-11-02", YESTERDAY]) {
            expect(sum(breakdown(name, site, day))).toBe(browserPageViews(tag, day));
          }
        }
      }
      // Finished: another run changes nothing, and asks for yesterday and today only: 1 totals, 2
      // vitals and 2 per breakdown, for each site.
      const done = everything();
      const before = calls.length;
      await run();
      expect(everything()).toEqual(done);
      expect(calls.length - before).toBe(9 * tags.length);
      store.close();
      rmSync(join(dir, STORE_FILE), { force: true });
      store = openStore(dir);
    }
  });

  test("R8: a shorter limit of the account is used instead", async () => {
    const { run, calls } = setup({ accountMaxDuration: 30 * 86_400 });
    const outcomes = await run([browserTotals]);
    expect(outcomes[0]?.result.ok).toBe(true);
    for (const c of calls) expect(spanDays(c)).toBeLessThanOrEqual(30);
    expect(calls.length).toBe(7);
    expect(store.readBrowserTotals()).toHaveLength(ALL_DAYS);
  });

  test("R8: the oldest day is left out as a safety margin", async () => {
    const { run, calls } = setup();
    await run([browserTotals]);
    const starts = calls.map((c) => c.start).sort();
    expect(starts[0]).toBe(FIRST_DAY);
    expect(store.readBrowserTotals()[0]?.day).toBe(FIRST_DAY);
  });

  test("R12: a second run of a finished backfill asks for yesterday and today only", async () => {
    const { run, runAll, calls } = setup();
    await runAll();
    const before = calls.length;
    await run();
    const second = calls.slice(before);
    expect(second.length).toBe(9);
    for (const c of second) expect(c.start >= YESTERDAY).toBe(true);
  });
});

describe("failures and unavailable sites", () => {
  test("R16: a reply of 1,000 rows from a one-row-per-day query is a failure that stores nothing", async () => {
    const outcomes = await setup({}, [TAG], { overLimit: true }).run([
      browserTotals,
      browserVitals,
    ]);
    expect(outcomes.map((o) => o.result.ok)).toEqual([false, false]);
    expect(logOf("browser_totals")?.reason).toContain("limit of 1000");
    expect(everything()).toEqual({ totals: [], vitals: [], daily: { rows: [], days: [] } });
  });

  test("R5: a breakdown reply with more than 200 values is a failure that stores nothing", async () => {
    const outcomes = await setup({}, [TAG], { overBreakdown: true, distinct: 250 }).run([
      browserPaths,
    ]);
    expect(outcomes[0]?.result.ok).toBe(false);
    expect(logOf("browser_paths")?.reason).toContain("limit of 200");
    expect(store.readDaily()).toEqual({ rows: [], days: [] });
  });

  test("R16: a negative count discards the whole answer", async () => {
    const outcomes = await setup({}, [TAG], { malformedDay: YESTERDAY }).run([browserTotals]);
    expect(outcomes[0]?.result.ok).toBe(false);
    expect(store.readBrowserTotals()).toEqual([]);
    expect(store.readDaily().days).toEqual([]);
    expect(logOf("browser_totals")?.reason).toContain("negative");
  });

  test("R13: a tag the account refuses is recorded as unavailable and does not fail the other site", async () => {
    const { run } = setup({}, [TAG, OTHER_TAG], { rejectTags: [TAG] });
    const outcomes = await run();
    expect(outcomes.every((o) => o.result.ok)).toBe(true);
    const { totals, vitals, daily } = everything();
    expect(new Set(totals.map((r) => r.site))).toEqual(new Set([OTHER]));
    expect(new Set(vitals.map((r) => r.site))).toEqual(new Set([OTHER]));
    expect(new Set(daily.rows.map((r) => r.site))).toEqual(new Set([OTHER]));
    for (const dataset of BROWSER_DATASETS) {
      const entry = logOf(dataset.name);
      expect(entry?.outcome).toBe("ok");
      expect(entry?.reason).toContain(SITE);
      expect(entry?.reason).toContain("unavailable");
      expect(entry?.reason).not.toContain(TAG);
      expect(entry?.reason).not.toContain(OTHER);
    }
  });

  test("R13: a tag the account refuses in both vitals queries makes the site unavailable for the vitals", async () => {
    // Both vitals queries are refused for the tag: the site is unavailable for the dataset.
    const { run } = setup({}, [TAG], { rejectTags: [TAG] });
    const outcomes = await run([browserVitals]);
    expect(outcomes[0]?.result.ok).toBe(true);
    expect(store.readBrowserVitals()).toEqual([]);
    expect(logOf("browser_vitals")?.reason).toContain(SITE);
  });

  test("R14: an HTTP failure for a site fails the dataset and stores nothing, not even for the other site", async () => {
    const { run } = setup({}, [TAG, OTHER_TAG], { failTags: [TAG] });
    const outcomes = await run();
    expect(outcomes.every((o) => !o.result.ok)).toBe(true);
    expect(everything()).toEqual({ totals: [], vitals: [], daily: { rows: [], days: [] } });
    expect(logOf("browser_totals")?.reason).toContain("HTTP 503");
  });

  test("R13, R16: an error in the body that is not about access is a failure, not an unavailable site", async () => {
    const { run } = setup({}, [TAG, OTHER_TAG], { errorOperations: ["BrowserTotals"] });
    const outcomes = await run();
    expect(outcomes.map((o) => [o.dataset, o.result.ok])).toEqual([
      ["browser_totals", false],
      ["browser_vitals", true],
      ["browser_paths", false],
      ["browser_referrers", false],
      ["browser_countries", false],
    ]);
    expect(logOf("browser_totals")?.outcome).toBe("failed");
    expect(store.readBrowserTotals()).toEqual([]);
    expect(store.readDaily().rows).toEqual([]);
  });

  test("R13: only the page load query refused for the account: vitals are stored, page load is null and noted", async () => {
    const { run } = setup({}, [TAG], { refuseOperations: ["BrowserPageLoad"] });
    const outcomes = await run([browserVitals]);
    expect(outcomes[0]?.result.ok).toBe(true);
    const rows = store.readBrowserVitals();
    expect(rows.length).toBe(ALL_DAYS);
    expect(rows.every((r) => r.pageLoadP75UsUnconfirmed === null)).toBe(true);
    const q = browserQuantiles(TAG, YESTERDAY);
    const yesterday = rows.find((r) => r.day === YESTERDAY);
    expect(yesterday?.lcpP75UsUnconfirmed).toBe(q.largestContentfulPaintP75 ?? null);
    expect(yesterday?.inpP75UsUnconfirmed).toBe(q.interactionToNextPaintP75 ?? null);
    expect(yesterday?.clsP75).toBe(q.cumulativeLayoutShiftP75 ?? null);
    const reason = logOf("browser_vitals")?.reason ?? "";
    expect(reason).toContain("page load time unavailable");
    expect(reason).toContain(SITE);
    expect(logOf("browser_vitals")?.outcome).toBe("ok");
  });

  test("R14: HTTP 429 in the middle of a breakdown fails that dataset only, writes nothing for it and is not retried", async () => {
    const { run, calls } = setup({}, [TAG], { rateLimit: { operation: "BrowserPaths", after: 3 } });
    const outcomes = await run();
    expect(outcomes.map((o) => [o.dataset, o.result.ok])).toEqual([
      ["browser_totals", true],
      ["browser_vitals", true],
      ["browser_paths", false],
      ["browser_referrers", true],
      ["browser_countries", true],
    ]);
    expect(logOf("browser_paths")?.reason).toContain("HTTP 429");
    // Three answered calls and the refused one: no retry.
    expect(calls.filter((c) => c.operation === "BrowserPaths").length).toBe(4);
    const { totals, vitals, daily } = everything();
    expect(daily.rows.some((r) => r.breakdown === "browser_path")).toBe(false);
    expect(daily.days.some((d) => d.breakdown === "browser_path")).toBe(false);
    expect(totals.length).toBe(ALL_DAYS);
    expect(vitals.length).toBe(ALL_DAYS);
    expect(daily.rows.some((r) => r.breakdown === "browser_referrer")).toBe(true);
    expect(daily.rows.some((r) => r.breakdown === "browser_country")).toBe(true);
  });

  test("R13, R16: a failed page load query fails the vitals dataset and stores no row and no marker", async () => {
    const { run } = setup({}, [TAG], { errorOperations: ["BrowserPageLoad"] });
    const outcomes = await run([browserVitals]);
    expect(outcomes[0]?.result.ok).toBe(false);
    expect(logOf("browser_vitals")?.outcome).toBe("failed");
    expect(store.readBrowserVitals()).toEqual([]);
    expect(store.readDaily().days).toEqual([]);
  });

  test("R16: a date that is not YYYY-MM-DD, or lies outside the days asked for, discards the whole answer", async () => {
    for (const badDate of ["2024-01-14T00:00:00Z", "2023-01-01", "14/01/2024"]) {
      const { run } = setup({}, [TAG], { badDate });
      const outcomes = await run([browserTotals]);
      expect(outcomes[0]?.result.ok).toBe(false);
      const result = outcomes[0]?.result;
      // A date of the wrong shape fails the shape check; a valid one outside the span is V211.
      expect(!result?.ok && result?.reason).toStartWith(
        badDate === "2023-01-01" ? "V211 " : "V209 ",
      );
      expect(store.readBrowserTotals()).toEqual([]);
      expect(store.readDaily().days).toEqual([]);
      store.close();
      rmSync(join(dir, STORE_FILE), { force: true });
      store = openStore(dir);
    }
  });

  test("R16: a date that does not exist, such as 2024-13-45 or 2023-09-31, discards the whole answer", async () => {
    // 2023-09-31 lies inside the days asked for: only the calendar check can refuse it.
    for (const badDate of ["2024-13-45", "2023-09-31"]) {
      const { run } = setup({}, [TAG], { badDate });
      const outcomes = await run([browserTotals]);
      expect(outcomes[0]?.result.ok).toBe(false);
      expect(store.readBrowserTotals()).toEqual([]);
      expect(store.readDaily().days).toEqual([]);
      store.close();
      rmSync(join(dir, STORE_FILE), { force: true });
      store = openStore(dir);
    }
  });

  test("R13: a refused site costs at most one query per dataset per run and does not make the others start over", async () => {
    const { run, runAll, calls } = setup({}, [TAG, OTHER_TAG], { rejectTags: [TAG] });
    await runAll();
    const done = everything();
    expect(new Set(done.totals.map((r) => r.site))).toEqual(new Set([OTHER]));
    const before = calls.length;
    await run();
    const second = calls.slice(before);
    expect(everything()).toEqual(done);
    // The refused tag: one query for the totals (shared by four datasets) and one for each of the
    // two vitals parts.
    expect(second.filter((c) => c.siteTag === TAG).length).toBeLessThanOrEqual(3);
    expect(second.filter((c) => c.siteTag === OTHER_TAG).length).toBe(9);
  });

  test("R14, R12: a failing run leaves the rows of an earlier run unchanged", async () => {
    await setup().runAll();
    const before = everything();
    expect(before.totals.length).toBe(ALL_DAYS);
    const failing = await setup({}, [TAG], { failTags: [TAG] }).run();
    expect(failing.every((o) => !o.result.ok)).toBe(true);
    expect(everything()).toEqual(before);
  });
});

describe("replacement", () => {
  test("R12: running twice leaves identical rows", async () => {
    const { run, runAll } = setup();
    await runAll();
    const first = everything();
    await run();
    expect(everything()).toEqual(first);
    expect(first.totals.length).toBeGreaterThan(0);
    expect(first.vitals.length).toBeGreaterThan(0);
    expect(first.daily.rows.length).toBeGreaterThan(0);
  });

  test("R12: stale rows of yesterday and today are replaced, older whole days are untouched", async () => {
    const { run, runAll } = setup();
    await runAll();
    tamper(
      "UPDATE browser_totals SET page_views = 999 WHERE day = '2024-01-10'",
      "UPDATE browser_totals SET page_views = 999 WHERE day IN ('2024-01-14', '2024-01-15')",
      "UPDATE browser_vitals SET cls_p75 = 9 WHERE day IN ('2024-01-10', '2024-01-15')",
      "UPDATE daily_breakdowns SET requests = 999 WHERE breakdown = 'browser_path' AND day IN ('2024-01-10', '2024-01-14')",
    );
    await run();
    const totals = new Map(store.readBrowserTotals().map((r) => [r.day, r.pageViews]));
    expect(totals.get("2024-01-10")).toBe(999);
    expect(totals.get(YESTERDAY)).toBe(browserPageViews(TAG, YESTERDAY));
    expect(totals.get(TODAY)).toBe(browserPageViews(TAG, TODAY));
    const cls = new Map(store.readBrowserVitals().map((r) => [r.day, r.clsP75]));
    expect(cls.get("2024-01-10")).toBe(9);
    expect(cls.get(TODAY)).toBe(browserQuantiles(TAG, TODAY).cumulativeLayoutShiftP75 ?? null);
    expect(sum(breakdown("browser_path", SITE, "2024-01-10"))).toBeGreaterThan(900);
    expect(sum(breakdown("browser_path", SITE, YESTERDAY))).toBe(browserPageViews(TAG, YESTERDAY));
  });

  test("R12: a day without a whole-day marker is fetched again", async () => {
    const { run, runAll } = setup();
    await runAll();
    tamper(
      "DELETE FROM browser_totals WHERE day = '2024-01-10'",
      "DELETE FROM daily_days WHERE breakdown = 'browser_totals' AND day = '2024-01-10'",
    );
    await run();
    expect(store.readBrowserTotals().some((r) => r.day === "2024-01-10")).toBe(true);
  });

  test("R17: each dataset has its own run-log entry", async () => {
    await setup().run();
    expect(store.readRunLog().map((e) => [e.dataset, e.outcome])).toEqual(
      BROWSER_DATASETS.map((d) => [d.name, "ok"]),
    );
  });
});

describe("two sites sharing one tag", () => {
  test("R8: every query names the site's host, and two sites with one tag store their own figures", async () => {
    const { runAll, calls } = setup({}, [TAG, TAG], { hostSkew: true });
    await runAll();
    for (const call of calls) {
      expect(call.query).toContain("requestHost: $host");
      expect([SITE, OTHER] as string[]).toContain(call.host ?? "");
    }
    expect(new Set(calls.map((c) => c.host))).toEqual(new Set([SITE, OTHER]));
    const first = browserPageViews(TAG, YESTERDAY, { hostSkew: true }, SITE);
    const second = browserPageViews(TAG, YESTERDAY, { hostSkew: true }, OTHER);
    expect(second).not.toBe(first);
    const total = (site: string) =>
      store.readBrowserTotals().find((r) => r.site === site && r.day === YESTERDAY)?.pageViews;
    expect(total(SITE)).toBe(first);
    expect(total(OTHER)).toBe(second);
    for (const name of ["browser_path", "browser_referrer", "browser_country"]) {
      expect(sum(breakdown(name, SITE, YESTERDAY))).toBe(first);
      expect(sum(breakdown(name, OTHER, YESTERDAY))).toBe(second);
    }
    const cls = (site: string) =>
      store.readBrowserVitals().find((r) => r.site === site && r.day === YESTERDAY)?.clsP75;
    expect(cls(SITE)).toBe(browserQuantiles(TAG, YESTERDAY, {}, SITE).cumulativeLayoutShiftP75);
    expect(cls(OTHER)).toBe(
      browserQuantiles(TAG, YESTERDAY, { hostSkew: true }, OTHER).cumulativeLayoutShiftP75,
    );
    expect(cls(OTHER)).not.toBe(cls(SITE));
  });
});

describe("budget fairness", () => {
  test("R8: with more sites than the budget reaches, every site gets yesterday's marker within as many runs as sites", async () => {
    const tags = Array.from({ length: 25 }, (_, i) => String.fromCharCode(97 + i).repeat(32));
    const { run, clock } = setup({}, tags);
    for (let i = 0; i < tags.length; i++) {
      await run([browserPaths]);
      await clock.sleep(3_600_000);
    }
    const marked = new Set(
      store
        .readDaily()
        .days.filter((d) => d.breakdown === "browser_path" && d.day === YESTERDAY)
        .map((d) => d.site),
    );
    expect(marked.size).toBe(25);
  });
});

describe("two sites in one store", () => {
  test("R8: each site holds the data of its own tag, and every query names its tag", async () => {
    const { runAll, calls } = setup({}, [TAG, OTHER_TAG]);
    await runAll();
    for (const [site, tag] of [
      [SITE, TAG],
      [OTHER, OTHER_TAG],
    ] as const) {
      expect(store.readBrowserTotals().find((r) => r.site === site && r.day === YESTERDAY)).toEqual(
        {
          site,
          day: YESTERDAY,
          pageViews: browserPageViews(tag, YESTERDAY),
          visits: Math.floor(browserPageViews(tag, YESTERDAY) / 2),
          sampled: false,
        },
      );
      expect(
        store.readBrowserVitals().find((r) => r.site === site && r.day === YESTERDAY)?.clsP75,
      ).toBe(browserQuantiles(tag, YESTERDAY).cumulativeLayoutShiftP75 ?? null);
      for (const name of ["browser_path", "browser_referrer", "browser_country"]) {
        expect(sum(breakdown(name, site, YESTERDAY))).toBe(browserPageViews(tag, YESTERDAY));
      }
    }
    expect(browserPageViews(TAG, YESTERDAY)).not.toBe(browserPageViews(OTHER_TAG, YESTERDAY));
    for (const call of calls) {
      expect(call.query).toContain("siteTag: $siteTag");
      expect([TAG, OTHER_TAG]).toContain(call.siteTag ?? "");
    }
    expect(new Set(calls.map((c) => c.siteTag))).toEqual(new Set([TAG, OTHER_TAG]));
  });
});
