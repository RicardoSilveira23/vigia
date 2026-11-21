import { afterEach, beforeEach, expect, test } from "bun:test";
import { dayIso, hourIso } from "../collection/store";
import { DAY_MS, HOUR_MS } from "../collection/window";
import { type Fixture, fixture, hours, request } from "./test-support";

// The fake clock starts at 2024-01-15T12:00:00Z. The default range is 30 days to the end of today;
// the days due are 2023-12-17 up to, not including, 2024-01-14.
const NOW = new Date("2024-01-15T12:00:00Z");
const FIRST_DAY = new Date("2023-12-17T00:00:00Z");
const LAST_DAY = new Date("2024-01-14T00:00:00Z");
const A = "example.com";
const B = "blog.example.com";

let fx: Fixture;
beforeEach(() => {
  fx = fixture();
});
afterEach(() => fx.close());

interface Spec {
  /** Percent of each day's 1000 requests answered 5xx. */
  readonly errors?: number;
  /** Percent of each day's 1000 requests blocked. */
  readonly blocked?: number;
  readonly lcpSeconds?: number;
  /** Percent of the hourly requests served from cache. */
  readonly cached?: number;
  /** Hours (ISO) left out of the hourly rows. */
  readonly skipHours?: readonly string[];
}

/** One site whose every check is good unless `spec` says otherwise. */
function seed(site: string, spec: Spec = {}): void {
  const hourly = [];
  for (let t = FIRST_DAY.getTime(); t < NOW.getTime(); t += HOUR_MS) {
    const hour = hourIso(new Date(t));
    if (spec.skipHours?.includes(hour)) continue;
    const cached = ((spec.cached ?? 80) * 50) / 100;
    hourly.push({
      site,
      hour,
      requests: 50,
      pageViews: 10,
      visits: 5,
      bytes: 1,
      cachedRequests: cached,
    });
  }
  fx.store.writeHourly(hourly, undefined);
  const rows = [];
  const rules = [];
  const vitals = [];
  const days = [];
  for (let t = FIRST_DAY.getTime(); t <= LAST_DAY.getTime(); t += DAY_MS) {
    const day = dayIso(new Date(t));
    const errors = Math.round(((spec.errors ?? 0) * 1000) / 100);
    rows.push({ site, day, other: false, value: "200", requests: 1000 - errors, sampled: false });
    if (errors > 0)
      rows.push({ site, day, other: false, value: "500", requests: errors, sampled: false });
    const blocked = Math.round(((spec.blocked ?? 0) * 1000) / 100);
    if (blocked > 0)
      rules.push({ site, day, rule: "rule", action: "block", requests: blocked, sampled: false });
    vitals.push({
      site,
      day,
      lcpP75UsUnconfirmed: (spec.lcpSeconds ?? 2) * 1_000_000,
      inpP75UsUnconfirmed: 100_000,
      clsP75: 0.05,
      pageLoadP75UsUnconfirmed: 1_000_000,
      sampled: false,
    });
    days.push({ site, day, total: 1000, sampled: false, complete: true });
  }
  fx.store.writeDaily("status", rows, days, undefined);
  fx.store.writeSecurityRules(
    "security_rule",
    rules,
    // A security day's total is the sum of its rule rows, as the collector stores it.
    days.map((d) => ({ ...d, total: Math.round(((spec.blocked ?? 0) * 1000) / 100) })),
    undefined,
  );
  fx.store.writeBrowserVitals(
    "browser_vitals",
    vitals,
    days.map((d) => ({ ...d, total: 0 })),
    undefined,
  );
}

async function overview(path = "/"): Promise<string> {
  const response = fx.handler()(request(path));
  expect(response.status).toBe(200);
  return response.text();
}

function looks(body: string): string {
  return /<section id="needs-a-look"[\s\S]*?<\/section>/.exec(body)?.[0] ?? "";
}

/** One bad and four warning checks over two sites. */
function seedProblems(): void {
  seed(A, { errors: 2, blocked: 6, lcpSeconds: 3.2 });
  seed(B, { cached: 40, skipHours: ["2024-01-02T04:00:00Z", "2024-01-02T05:00:00Z"] });
}

test("R56: the overview opens on the checks rated warning or bad, bad first, each linking to its site", async () => {
  seedProblems();
  const body = await overview();
  const section = looks(body);
  // The list sits before the first site section and its heading is "Needs a look".
  expect(body.indexOf('id="needs-a-look"')).toBeLessThan(body.indexOf("<section>"));
  expect(section).toContain("<h2>Needs a look</h2>");
  const entries = [...section.matchAll(/<li><a href="([^"]*)">([\s\S]*?)<\/a><\/li>/g)];
  expect(entries).toHaveLength(5);
  const text = entries.map((e) =>
    (e[2] ?? "")
      .replace(/<[^>]*>/g, " ")
      .replace(/\s+/g, " ")
      .trim(),
  );
  // Bad first, then warnings in site order and check order.
  expect(text[0]).toContain("Bad example.com Server errors are 2.0% of requests");
  expect(text[1]).toContain("Warning example.com Blocked requests are high at 6.0%");
  expect(text[2]).toContain("Needs work example.com Pages are slow: LCP 3.20 s");
  expect(text[3]).toContain("Warning blog.example.com Cache hit rate is low at 40.0%");
  expect(text[4]).toContain("Warning blog.example.com No data for 2 hours, from 2024-01-02 04:00");
  // Each entry is one link to its site, the range kept; the default range needs none.
  expect(entries.map((e) => e[1])).toEqual([
    "/site/example.com",
    "/site/example.com",
    "/site/example.com",
    "/site/blog.example.com",
    "/site/blog.example.com",
  ]);
  expect(entries[0]?.[2]).toContain('class="state bad"');
  expect(entries[1]?.[2]).toContain('class="state warn"');
  const week = looks(await overview("/?range=90d"));
  expect(week).toContain('href="/site/example.com?range=90d"');
});

test("R57: with no check rated warning or bad the overview says Nothing needs a look", async () => {
  seed(A);
  seed(B);
  const body = await overview();
  const section = looks(body);
  expect(section).toContain("Nothing needs a look");
  expect(section).toContain('class="state good"');
  expect(section).not.toContain("<li>");
  expect(body).not.toContain("Needs a look");
});

test("R59: an unavailable dataset or fewer than 200 requests reads not measured and is not listed", async () => {
  // Site A's vitals are recorded as unavailable; site B has too little traffic to rate a share.
  seed(A, { lcpSeconds: 9 });
  fx.run({ dataset: "browser_vitals", reason: `${A}: unavailable (plan)` });
  fx.store.writeHourly(
    [
      {
        site: B,
        hour: "2024-01-10T00:00:00Z",
        requests: 50,
        pageViews: 1,
        visits: 1,
        bytes: 1,
        cachedRequests: 0,
      },
    ],
    undefined,
  );
  fx.store.writeDaily(
    "status",
    [{ site: B, day: "2024-01-10", other: false, value: "500", requests: 199, sampled: false }],
    [{ site: B, day: "2024-01-10", total: 199, sampled: false, complete: true }],
    undefined,
  );
  const body = await overview();
  const section = looks(body);
  expect(section).not.toContain("Pages are slow");
  expect(section).not.toContain("Server errors");
  expect(section).not.toContain("Cache hit rate");
});

test("R82: at most three entries show and the rest sit behind a disclosure naming their count", async () => {
  seedProblems();
  const section = looks(await overview());
  const [shown, rest] = section.split("<details>");
  expect(shown?.match(/<li>/g)).toHaveLength(3);
  expect(rest).toContain("<summary>2 more</summary>");
  expect(rest?.match(/<li>/g)).toHaveLength(2);
  // With three or fewer entries there is no disclosure.
  fx.close();
  fx = fixture();
  seed(A, { errors: 2 });
  seed(B);
  expect(looks(await overview())).not.toContain("<details>");
});

test("R56: the markup holds no style attribute and no style element", async () => {
  seedProblems();
  const body = await overview();
  expect(body).not.toMatch(/\sstyle=/);
  expect(body).not.toContain("<style");
});

test("R58: the sums made in the database equal those of the row queries", () => {
  seedProblems();
  const [from, to] = ["2023-12-17", "2024-01-14"];
  for (const site of [A, B]) {
    const found = fx.reading.checkFigures(site, from, to);
    const rows = fx.reading.statusSeries(site, from, to, 10);
    expect(found.days).toEqual(
      rows.map((r) => ({
        day: r.key,
        requests: r.s2xx + r.s3xx + r.s4xx + r.s5xx + r.sOther,
        serverErrors: r.s5xx,
      })),
    );
    const blocked = fx.reading
      .securityRuleSeries(site, from, to, 7)
      .counts.reduce((n, c) => n + c.requests, 0);
    expect(found.blocked).toBe(
      fx.reading.securityRuleSeries(site, from, to, 7).buckets.length === 0 ? null : blocked,
    );
  }
  expect(fx.reading.checkFigures(A, "2030-01-01", "2030-02-01").blocked).toBeNull();
});

test("R58: the first missing hour is found in the head, a whole day, and the tail of a span", () => {
  const span = (from: string, to: string) => [new Date(from), new Date(to)] as const;
  // Stored: 2024-01-01 06:00 up to 2024-01-04 12:00, less 2024-01-02 17:00 and 2024-01-04 03:00.
  const skip = ["2024-01-02T17:00:00Z", "2024-01-04T03:00:00Z"];
  fx.store.writeHourly(hours(A, "2024-01-01T06:00:00Z", "2024-01-04T12:00:00Z", skip), undefined);
  const first = (from: string, to: string) => fx.reading.firstMissingHour(A, ...span(from, to));
  expect(first("2024-01-01T06:00:00Z", "2024-01-04T12:00:00Z")).toBe("2024-01-02T17:00:00Z");
  expect(first("2024-01-01T00:00:00Z", "2024-01-04T12:00:00Z")).toBe("2024-01-01T00:00:00Z");
  expect(first("2024-01-03T00:00:00Z", "2024-01-04T12:00:00Z")).toBe("2024-01-04T03:00:00Z");
  expect(first("2024-01-04T04:00:00Z", "2024-01-04T12:00:00Z")).toBeNull();
  expect(first("2024-01-04T04:00:00Z", "2024-01-04T14:00:00Z")).toBe("2024-01-04T12:00:00Z");
  expect(first("2024-01-01T06:00:00Z", "2024-01-02T17:00:00Z")).toBeNull();
});
