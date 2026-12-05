import { Database } from "bun:sqlite";
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DAILY_DATASETS, queriesOf, SPECS } from "./daily";
import { DATASETS, type Dataset, runDatasets } from "./datasets";
import { FakeClock } from "./fakes";
import { openStore, STORE_FILE, type Store, type StoredDailyRow } from "./store";
import {
  type CloudflareOptions,
  dailyGroups,
  fakeCloudflare,
  SITES,
  testClient,
  testConfig,
} from "./test-support";
import { DAY_MS } from "./window";

const NOW = Date.parse("2024-01-15T12:00:00Z"); // the fake clock's time
const TODAY = Date.parse("2024-01-15T00:00:00Z");
const YESTERDAY = TODAY - DAY_MS;
const SITE = SITES[0];
const ALL_DAYS = 31; // the zone fixture reaches back 31 days: 2023-12-16 to 2024-01-15 are whole

let dir = "";
let store: Store;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "vigia-daily-"));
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
  const run = (datasets: readonly Dataset[] = DAILY_DATASETS) =>
    runDatasets(datasets, { client, store, clock, config });
  return { run, calls: cloudflare.calls, clock };
}

function dataset(name: string): Dataset {
  const found = DAILY_DATASETS.find((d) => d.name === name);
  if (found === undefined) throw new Error(`no dataset ${name}`);
  return found;
}

function stored(breakdown: string, site: string, day: string): StoredDailyRow[] {
  return store
    .readDaily()
    .rows.filter((r) => r.breakdown === breakdown && r.site === site && r.day === day);
}

const sum = (rows: readonly { requests: number }[]) => rows.reduce((n, r) => n + r.requests, 0);

/** What the fake holds for a site and one whole day (or today up to now), as [value, count]. */
function held(operation: string, site: string, startMs: number, options: CloudflareOptions = {}) {
  const end = startMs === TODAY ? NOW : startMs + DAY_MS;
  return dailyGroups(operation, site, startMs, end, options.daily).map((s) => [
    String(s.value),
    s.count,
  ]);
}

/** Changes the store behind its back, as a stand-in for rows of an earlier run. */
function tamper(...statements: string[]): void {
  const db = new Database(join(dir, STORE_FILE));
  for (const statement of statements) db.run(statement);
  db.close();
}

const BREAKDOWNS: readonly (readonly [string, string, string])[] = [
  ["daily_paths", "path", "DailyPaths"],
  ["daily_countries", "country", "DailyCountries"],
  ["daily_statuses", "status", "DailyStatuses"],
  ["daily_cache", "cache", "DailyCache"],
  ["daily_user_agents", "user_agent", "DailyUserAgents"],
  ["daily_paths_404", "path_404", "DailyPaths404"],
  ["daily_paths_5xx", "path_5xx", "DailyPaths5xx"],
  ["daily_device_types", "device_type", "DailyDeviceTypes"],
  ["daily_browser_families", "browser_family", "DailyBrowserFamilies"],
];

describe("registration", () => {
  test("R4: the nine daily datasets are registered with the run, after the hourly one and before the security and browser ones, the watched paths and the zone series last", () => {
    expect(DATASETS.map((d) => d.name)).toEqual([
      "hourly_totals",
      ...BREAKDOWNS.map(([name]) => name),
      "security_rules",
      "security_paths",
      "browser_totals",
      "browser_vitals",
      "browser_paths",
      "browser_referrers",
      "browser_countries",
      "watched_paths",
      "zone_daily",
    ]);
  });

  test("R4: no referrer breakdown is collected", () => {
    expect(SPECS.map((s) => s.breakdown)).not.toContain("referrer");
  });
});

describe("daily breakdowns", () => {
  for (const [name, breakdown, operation] of BREAKDOWNS) {
    test(`R4: ${name} stores the fixture's values with their counts per site and day`, async () => {
      const { run } = setup();
      const outcomes = await run([dataset(name)]);
      expect(outcomes).toEqual([{ dataset: name, result: { ok: true } }]);
      for (const site of SITES) {
        for (const start of [YESTERDAY, TODAY]) {
          const day = new Date(start).toISOString().slice(0, 10);
          const rows = stored(breakdown, site, day).filter((r) => !r.other);
          const expected = held(operation, site, start);
          expect(expected.length).toBeGreaterThan(0);
          expect(rows.map((r) => [r.value, r.requests]).sort()).toEqual([...expected].sort());
        }
      }
    });
  }

  test("R4: statuses are stored as text, countries as given", async () => {
    await setup().run([dataset("daily_statuses"), dataset("daily_countries")]);
    const statuses = stored("status", SITE, "2024-01-14").map((r) => r.value);
    expect(statuses).toContain("404");
    expect(statuses).toContain("200");
    expect(stored("country", SITE, "2024-01-14").map((r) => r.value)).toEqual(["DE", "PT", "US"]);
  });

  test("R4: the path breakdown asks for page views only, the others for every request", async () => {
    const { run, calls } = setup();
    await run([dataset("daily_paths"), dataset("daily_countries")]);
    for (const call of calls.filter((c) => c.operation.startsWith("DailyPaths"))) {
      expect(call.query).toContain('edgeResponseContentTypeName: "html"');
      expect(call.query).toContain("edgeResponseStatus_geq: 200");
      expect(call.query).toContain("edgeResponseStatus_lt: 300");
    }
    for (const call of calls.filter((c) => c.operation.startsWith("DailyCountries"))) {
      expect(call.query).not.toContain("edgeResponseContentTypeName");
    }
  });

  test("R4: every site and day has a marker with the day's total, empty days included", async () => {
    const { run } = setup({ daily: { silentDay: "2024-01-10" } });
    await run([dataset("daily_countries")]);
    const { days } = store.readDaily();
    expect(days).toHaveLength(ALL_DAYS * SITES.length);
    const quiet = days.filter((d) => d.day === "2024-01-10");
    expect(quiet.map((d) => d.total)).toEqual([0, 0]);
    expect(stored("country", SITE, "2024-01-10")).toEqual([]);
    const busy = days.find((d) => d.day === "2024-01-14" && d.site === SITE);
    expect(busy?.total).toBe(sum(stored("country", SITE, "2024-01-14")));
  });

  test("R5: 250 distinct values give 200 rows plus other, and the rows add up to the total", async () => {
    const options: CloudflareOptions = { daily: { distinct: 250 } };
    await setup(options).run([dataset("daily_paths")]);
    for (const site of SITES) {
      const rows = stored("path", site, "2024-01-14");
      const total = sum(
        dailyGroups("DailyPaths", site, YESTERDAY, TODAY, options.daily).map((s) => ({
          requests: s.count,
        })),
      );
      const kept = rows.filter((r) => !r.other);
      const other = rows.filter((r) => r.other);
      expect(kept).toHaveLength(200);
      expect(other).toHaveLength(1);
      expect(other[0]?.value).toBe("");
      expect(sum(rows)).toBe(total);
      const marker = store.readDaily().days.find((d) => d.site === site && d.day === "2024-01-14");
      expect(marker?.total).toBe(total);
      // 83 values have the highest count (3) and 83 the next (2): all are kept.
      expect(kept.filter((r) => r.requests === 3)).toHaveLength(83);
      expect(kept.filter((r) => r.requests === 2)).toHaveLength(83);
    }
  });

  test("R5: the day's total comes from a query with the same filter and 10000 groups", async () => {
    const { run, calls } = setup();
    await run([dataset("daily_paths")]);
    const totals = calls.filter((c) => c.operation === "DailyPathsTotals");
    expect(totals.length).toBeGreaterThan(0);
    for (const call of totals) {
      expect(call.query).toContain("limit: 10000");
      expect(call.query).toContain('edgeResponseContentTypeName: "html"');
      expect(call.hosts).toEqual([...SITES]);
    }
    const breakdown = calls.filter((c) => c.operation === "DailyPaths");
    expect(breakdown.length).toBeGreaterThan(0);
    for (const call of breakdown) expect(call.query).toContain("limit: 200");
  });

  test("R6: 250 distinct 404 and 5xx paths give the 100 most requested, and no other row", async () => {
    const { run, calls } = setup({ daily: { distinct: 250 } });
    await run([dataset("daily_paths_404"), dataset("daily_paths_5xx")]);
    for (const breakdown of ["path_404", "path_5xx"]) {
      const rows = stored(breakdown, SITE, "2024-01-14");
      expect(rows).toHaveLength(100);
      expect(rows.some((r) => r.other)).toBe(false);
      // 83 of the 250 values have the highest count, 3; the other 17 rows have 2.
      expect(rows.filter((r) => r.requests === 3)).toHaveLength(83);
      expect(rows.filter((r) => r.requests === 2)).toHaveLength(17);
    }
    const notFound = calls.filter((c) => c.operation === "DailyPaths404");
    expect(notFound.length).toBeGreaterThan(0);
    for (const call of notFound) {
      expect(call.query).toContain("limit: 100");
      expect(call.query).toContain("edgeResponseStatus: 404");
    }
    const serverError = calls.filter((c) => c.operation === "DailyPaths5xx");
    expect(serverError.length).toBeGreaterThan(0);
    for (const call of serverError) {
      expect(call.query).toContain("limit: 100");
      expect(call.query).toContain("edgeResponseStatus_geq: 500");
      expect(call.query).toContain("edgeResponseStatus_lt: 600");
    }
  });

  test("R6: with the default fixture, the paths of those statuses are stored", async () => {
    await setup().run([dataset("daily_paths_404"), dataset("daily_paths_5xx")]);
    expect(stored("path_404", SITE, "2024-01-14").map((r) => r.value)).toEqual([
      "/missing/a",
      "/missing/b",
    ]);
    expect(stored("path_5xx", SITE, "2024-01-14").map((r) => r.value)).toEqual([
      "/api/export",
      "/api/report",
    ]);
  });
});

describe("what is never stored", () => {
  const options: CloudflareOptions = { daily: { queryString: true, longPath: true } };

  test("R18: no query string or fragment is stored, and paths that differ only by it merge", async () => {
    await setup(options).run([dataset("daily_paths")]);
    const rows = stored("path", SITE, "2024-01-14");
    expect(rows.length).toBeGreaterThan(0);
    for (const row of rows) {
      expect(row.value).not.toContain("?");
      expect(row.value).not.toContain("#");
      expect(row.value).not.toContain("token");
    }
    expect(rows.find((r) => r.value === "/search")?.requests).toBe(5);
    expect(rows.find((r) => r.value === "/page")?.requests).toBe(1);
  });

  test("R18: no query asks for a client address, a query string or a referrer", async () => {
    const { run, calls } = setup(options);
    await run();
    expect(calls.length).toBeGreaterThan(0);
    for (const call of calls) {
      expect(call.query).not.toMatch(/clientIP|clientRequestQuery|referer|referrer/i);
    }
  });

  test("R19: a path of 2000 characters is stored as 512", async () => {
    await setup(options).run([dataset("daily_paths")]);
    const rows = stored("path", SITE, "2024-01-14");
    const long = rows.filter((r) => r.value.startsWith("/xxx"));
    expect(long).toHaveLength(1);
    expect(long[0]?.value).toHaveLength(512);
    for (const row of rows) expect(row.value.length).toBeLessThanOrEqual(512);
  });
});

describe("sampling", () => {
  test("R20: a sampled answer sets the flag on the rows, the other row and the day", async () => {
    await setup({ daily: { sampleInterval: 2, distinct: 250 } }).run([dataset("daily_paths")]);
    const rows = stored("path", SITE, "2024-01-14");
    expect(rows.some((r) => r.other)).toBe(true);
    expect(rows.every((r) => r.sampled)).toBe(true);
    const { days } = store.readDaily();
    expect(days.length).toBeGreaterThan(0);
    expect(days.every((d) => d.sampled)).toBe(true);
  });

  test("R20: an interval of 1 leaves the flag unset", async () => {
    await setup({ daily: { sampleInterval: 1, distinct: 250 } }).run([dataset("daily_paths")]);
    const { rows, days } = store.readDaily();
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.some((r) => r.sampled)).toBe(false);
    expect(days.some((d) => d.sampled)).toBe(false);
  });
});

describe("unavailable fields and malformed answers", () => {
  test("R13: a field the zone leaves out stops only the breakdown that needs it, with a reason", async () => {
    const { run, calls } = setup({ missingFields: ["dimensions_userAgent"] });
    const outcomes = await run();
    expect(outcomes.filter((o) => !o.result.ok).map((o) => o.dataset)).toEqual([
      "daily_user_agents",
    ]);
    const log = store.readRunLog();
    expect(log).toHaveLength(DAILY_DATASETS.length);
    const entry = log.find((e) => e.dataset === "daily_user_agents");
    expect(entry?.outcome).toBe("failed");
    expect(entry?.reason).toContain("dimensions_userAgent");
    expect(log.filter((e) => e.outcome === "ok")).toHaveLength(DAILY_DATASETS.length - 1);
    const { rows } = store.readDaily();
    expect(rows.some((r) => r.breakdown === "user_agent")).toBe(false);
    for (const breakdown of ["path", "country", "status", "cache", "path_404", "path_5xx"]) {
      expect(rows.some((r) => r.breakdown === breakdown)).toBe(true);
    }
    expect(calls.some((c) => c.operation === "DailyUserAgents")).toBe(false);
  });

  test("R13: a missing filter field stops the datasets that filter on it", async () => {
    const outcomes = await setup({
      missingFields: ["dimensions_edgeResponseContentTypeName"],
    }).run();
    expect(outcomes.filter((o) => !o.result.ok).map((o) => o.dataset)).toEqual([
      "daily_paths",
      "daily_device_types",
      "daily_browser_families",
    ]);
  });

  test("R16: a negative count discards the whole answer, so no row of the dataset is written", async () => {
    const { run } = setup({ daily: { malformedDay: "2024-01-14" } });
    const outcomes = await run([dataset("daily_countries"), dataset("daily_statuses")]);
    expect(outcomes.map((o) => o.result.ok)).toEqual([false, false]);
    expect(store.readDaily()).toEqual({ rows: [], days: [] });
    const log = store.readRunLog();
    expect(log.map((e) => e.outcome)).toEqual(["failed", "failed"]);
    expect(log[0]?.reason).toContain("negative");
    expect(log[0]?.reason).not.toContain("token-marker");
  });

  test("R16: an answer with more groups than the limit is malformed", async () => {
    const { run } = setup({ daily: { distinct: 250, overLimit: true } });
    const outcomes = await run([dataset("daily_paths_404")]);
    expect(outcomes[0]?.result.ok).toBe(false);
    expect(store.readDaily().rows).toEqual([]);
    expect(store.readRunLog()[0]?.reason).toStartWith("V210 ");
    expect(store.readRunLog()[0]?.reason).toContain("limit of 100");
  });

  test("R16: a failure on any day leaves rows for no day of that dataset", async () => {
    const { run } = setup({ failStart: "2024-01-15T00:00:00.000Z" });
    const outcomes = await run([dataset("daily_cache")]);
    expect(outcomes[0]?.result.ok).toBe(false);
    expect(store.readDaily()).toEqual({ rows: [], days: [] });
    const reason = store.readRunLog()[0]?.reason ?? "";
    expect(reason).toContain("HTTP 401");
    expect(reason).not.toContain("token-marker");
  });

  test("R16: the token never appears in the run log", async () => {
    await setup({ failStart: "2024-01-14T00:00:00.000Z" }).run();
    const log = store.readRunLog();
    expect(log.every((e) => e.outcome === "failed")).toBe(true);
    expect(JSON.stringify(log)).not.toContain("token-marker");
  });
});

describe("catch-up and re-fetch", () => {
  test("R17: a run leaves one log entry per dataset", async () => {
    await setup().run();
    const log = store.readRunLog();
    expect(log.map((e) => e.dataset)).toEqual(BREAKDOWNS.map(([name]) => name));
    expect(log.every((e) => e.outcome === "ok" && e.reason === null)).toBe(true);
  });

  test("R4: every query is filtered by host", async () => {
    const { run, calls } = setup();
    await run();
    expect(calls.length).toBeGreaterThan(0);
    for (const call of calls) {
      expect(call.query).toContain('requestSource: "eyeball"');
      if (call.operation.endsWith("Totals")) {
        expect(call.query).toContain("clientRequestHTTPHost_in: $hosts");
        expect(call.hosts).toEqual([...SITES]);
      } else {
        expect(call.query).toContain("clientRequestHTTPHost: $host");
        expect(SITES as readonly (string | undefined)[]).toContain(call.host);
      }
    }
  });

  test("R12: two runs over the same data leave identical rows", async () => {
    const { run } = setup();
    await run();
    const first = store.readDaily();
    expect(first.rows.length).toBeGreaterThan(0);
    await run();
    expect(store.readDaily()).toEqual(first);
    expect(store.readRunLog()).toHaveLength(2 * DAILY_DATASETS.length);
  });

  test("R12: today and yesterday are fetched again and replaced, older days are untouched", async () => {
    const { run, calls } = setup();
    await run([dataset("daily_countries")]);
    const before = calls.length;
    const clean = store.readDaily();
    tamper(
      "UPDATE daily_breakdowns SET requests = 999999 WHERE day IN ('2024-01-14', '2024-01-10')",
      "UPDATE daily_days SET total = 999999 WHERE day = '2024-01-14'",
    );
    await run([dataset("daily_countries")]);
    const after = store.readDaily();
    const on = <T extends { day: string }>(rows: readonly T[], day: string) =>
      rows.filter((r) => r.day === day);
    expect(on(after.rows, "2024-01-14")).toEqual(on(clean.rows, "2024-01-14"));
    expect(on(after.days, "2024-01-14")).toEqual(on(clean.days, "2024-01-14"));
    const older = on(after.rows, "2024-01-10");
    expect(older.length).toBeGreaterThan(0);
    expect(older.every((r) => r.requests === 999999)).toBe(true);
    const refetched = new Set(calls.slice(before).map((c) => c.start.slice(0, 10)));
    expect([...refetched].sort()).toEqual(["2024-01-14", "2024-01-15"]);
  });

  test("R11: a day with no traffic is stored as empty and not fetched again", async () => {
    const { run, calls } = setup({ daily: { silentDay: "2024-01-10" } });
    await run([dataset("daily_statuses")]);
    const before = calls.length;
    expect(calls.some((c) => c.start.startsWith("2024-01-10"))).toBe(true);
    await run([dataset("daily_statuses")]);
    expect(calls.slice(before).some((c) => c.start.startsWith("2024-01-10"))).toBe(false);
  });

  test("R11: a store missing three days is filled in one run", async () => {
    const { run, calls } = setup();
    await run([dataset("daily_cache")]);
    tamper(
      "DELETE FROM daily_days WHERE day >= '2024-01-11' AND day < '2024-01-14'",
      "DELETE FROM daily_breakdowns WHERE day >= '2024-01-11' AND day < '2024-01-14'",
    );
    const before = calls.length;
    await run([dataset("daily_cache")]);
    const days = new Set(calls.slice(before).map((c) => c.start.slice(0, 10)));
    expect([...days].sort()).toEqual([
      "2024-01-11",
      "2024-01-12",
      "2024-01-13",
      "2024-01-14",
      "2024-01-15",
    ]);
    expect(store.readDaily().days).toHaveLength(ALL_DAYS * SITES.length);
  });

  test("R11: days older than the limit from discovery are not requested", async () => {
    const { run, calls } = setup();
    await run([dataset("daily_cache")]);
    const oldest = Date.parse("2023-12-16T00:00:00Z");
    expect(calls.length).toBeGreaterThan(0);
    for (const call of calls) expect(Date.parse(call.start)).toBeGreaterThanOrEqual(oldest);
    expect(Math.min(...store.readDaily().days.map((d) => Date.parse(d.day)))).toBe(oldest);
  });

  test("R21: stored rows of an older day are never changed, only missing sites are added", async () => {
    const row = {
      site: SITE,
      day: "2024-01-10",
      other: false,
      value: "hit",
      requests: 777,
      sampled: false,
    };
    store.writeDaily(
      "cache",
      [row],
      [{ site: SITE, day: "2024-01-10", total: 777, sampled: false, complete: true }],
      undefined,
    );
    await setup().run([dataset("daily_cache")]);
    expect(stored("cache", SITE, "2024-01-10")).toEqual([{ ...row, breakdown: "cache" }]);
    expect(stored("cache", SITES[1], "2024-01-10").length).toBeGreaterThan(0);
  });

  test("R11: a day stored partial while it was today is completed after a two-day outage", async () => {
    const { run, clock } = setup();
    await run([dataset("daily_countries")]);
    const partial = store.readDaily().days.filter((d) => d.day === "2024-01-15");
    expect(partial.map((d) => d.complete)).toEqual([false, false]);
    expect(
      store
        .readDaily()
        .days.filter((d) => d.day === "2024-01-14")
        .every((d) => d.complete),
    ).toBe(true);
    tamper("UPDATE daily_breakdowns SET requests = 999999 WHERE day = '2024-01-10'");

    await clock.sleep(2 * DAY_MS); // the program was down: it is now 2024-01-17
    await run([dataset("daily_countries")]);
    const after = store.readDaily();
    // The day that was partial now holds the whole day.
    for (const site of SITES) {
      const rows = after.rows.filter((r) => r.site === site && r.day === "2024-01-15");
      const whole = dailyGroups("DailyCountries", site, TODAY, TODAY + DAY_MS);
      expect(rows.map((r) => [r.value, r.requests]).sort()).toEqual(
        whole.map((g) => [String(g.value), g.count]).sort(),
      );
    }
    expect(after.days.filter((d) => d.day === "2024-01-15").every((d) => d.complete)).toBe(true);
    expect(after.days.filter((d) => d.day === "2024-01-16").length).toBe(SITES.length);
    // The last day is today again and partial; older whole days are untouched.
    expect(after.days.filter((d) => d.day === "2024-01-17").every((d) => !d.complete)).toBe(true);
    const older = after.rows.filter((r) => r.day === "2024-01-10");
    expect(older.length).toBeGreaterThan(0);
    expect(older.every((r) => r.requests === 999999)).toBe(true);

    // A second run over the same data leaves identical rows (R12).
    await run([dataset("daily_countries")]);
    expect(store.readDaily()).toEqual(after);
  });
});

describe("device classes and browser families", () => {
  const FIXTURES = join(import.meta.dir, "../../tests/fixtures/cloudflare");
  const squash = (text: string) => text.replace(/\s+/g, " ").trim();
  const NEW: readonly (readonly [string, string, string, string])[] = [
    ["daily_device_types", "device_type", "DailyDeviceTypes", "http-device-types"],
    ["daily_browser_families", "browser_family", "DailyBrowserFamilies", "http-browser-families"],
  ];
  const specOf = (name: string) => {
    const found = SPECS.find((s) => s.dataset === name);
    if (found === undefined) throw new Error(`no spec ${name}`);
    return found;
  };

  test("R131: page views by device class and by browser family are stored per site and day under the daily breakdown's rules", async () => {
    // Values as the fake holds them, for every site and day, with the day's total on the marker.
    const plain = setup();
    await plain.run(NEW.map(([name]) => dataset(name)));
    for (const [, breakdown, operation] of NEW) {
      for (const site of SITES) {
        for (const start of [YESTERDAY, TODAY]) {
          const day = new Date(start).toISOString().slice(0, 10);
          const rows = stored(breakdown, site, day);
          const expected = held(operation, site, start);
          expect(expected.length).toBeGreaterThan(0);
          expect(rows.some((r) => r.other)).toBe(false);
          expect(rows.map((r) => [r.value, r.requests]).sort()).toEqual([...expected].sort());
          const marker = store
            .readDaily()
            .days.find((d) => d.site === site && d.day === day && d.breakdown === breakdown);
          expect(marker?.total).toBe(sum(rows));
        }
      }
      const days = store.readDaily().days.filter((d) => d.breakdown === breakdown);
      expect(days).toHaveLength(ALL_DAYS * SITES.length);
    }
    // Page views only, per host, with the same filter on the totals query.
    for (const [, , operation] of NEW) {
      const calls = plain.calls.filter((c) => c.operation.startsWith(operation));
      expect(calls.some((c) => c.operation === `${operation}Totals`)).toBe(true);
      for (const call of calls) {
        expect(call.query).toContain('edgeResponseContentTypeName: "html"');
        expect(call.query).toContain("edgeResponseStatus_geq: 200");
        expect(call.query).toContain("edgeResponseStatus_lt: 300");
      }
    }
  });

  test("R131: the cap keeps 200 values and an other row, and a sampled answer is marked", async () => {
    const options: CloudflareOptions = { daily: { distinct: 250, sampleInterval: 2 } };
    await setup(options).run(NEW.map(([name]) => dataset(name)));
    for (const [, breakdown, operation] of NEW) {
      for (const site of SITES) {
        const rows = stored(breakdown, site, "2024-01-14");
        const total = sum(
          dailyGroups(operation, site, YESTERDAY, TODAY, options.daily).map((s) => ({
            requests: s.count,
          })),
        );
        expect(rows.filter((r) => !r.other)).toHaveLength(200);
        expect(rows.filter((r) => r.other)).toHaveLength(1);
        expect(sum(rows)).toBe(total);
        expect(rows.every((r) => r.sampled)).toBe(true);
      }
    }
  });

  test("R131: the queries are the ones in the fixtures, and the fixtures parse", () => {
    for (const [name, , operation, fixture] of NEW) {
      const [breakdown] = queriesOf(specOf(name));
      expect(squash(breakdown ?? "")).toBe(
        squash(readFileSync(join(FIXTURES, `${fixture}.graphql`), "utf8")),
      );
      expect(breakdown).toContain(`query ${operation}(`);
      const body = JSON.parse(readFileSync(join(FIXTURES, `${fixture}.json`), "utf8"));
      const groups = body.data.viewer.zones[0].t as { dimensions: Record<string, unknown> }[];
      expect(groups.length).toBeGreaterThan(0);
      for (const g of groups) expect(Object.keys(g.dimensions)).toEqual([specOf(name).dimension]);
    }
  });

  test("R18: neither query asks for an address, a query string or the full user agent", () => {
    for (const [name] of NEW) {
      for (const query of queriesOf(specOf(name))) {
        const words = query.split(/\W+/);
        expect(words).not.toContain("userAgent");
        expect(query).not.toMatch(/clientIP|clientRequestQuery|referer|referrer/i);
      }
    }
  });

  for (const [rejected, failed, lost] of [
    ["clientDeviceType", "daily_device_types", "device_type"],
    ["userAgentBrowser", "daily_browser_families", "browser_family"],
  ] as const) {
    test(`R132: a rejected device or browser query fails alone and is named (${rejected})`, async () => {
      const { run } = setup({ daily: { rejectFields: [rejected] } });
      const outcomes = await run(DATASETS);
      expect(outcomes.filter((o) => !o.result.ok).map((o) => o.dataset)).toEqual([failed]);
      const log = store.readRunLog();
      expect(log).toHaveLength(DATASETS.length);
      const entry = log.find((e) => e.dataset === failed);
      expect(entry?.outcome).toBe("failed");
      expect(entry?.reason).toContain("rejected");
      expect(log.filter((e) => e.outcome === "failed")).toHaveLength(1);
      const { rows, days } = store.readDaily();
      expect(rows.some((r) => r.breakdown === lost)).toBe(false);
      expect(days.some((d) => d.breakdown === lost)).toBe(false);
      for (const [name, breakdown] of BREAKDOWNS) {
        if (name !== failed) expect(rows.some((r) => r.breakdown === breakdown)).toBe(true);
      }
    });
  }
});
