import { afterEach, beforeEach, expect, test } from "bun:test";
import { dayIso, hourIso } from "../collection/store";
import { DAY_MS, HOUR_MS } from "../collection/window";
import { readChecks } from "./check-figures";
import { resolveRange } from "./range";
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

async function overview(path = "/", sites?: readonly string[]): Promise<string> {
  const response = fx.handler(sites === undefined ? {} : { sites })(request(path));
  expect(response.status).toBe(200);
  return response.text();
}

function looks(body: string): string {
  return /<section id="banners"[\s\S]*?<\/section>/.exec(body)?.[0] ?? "";
}

async function site(name: string, query = ""): Promise<string> {
  const response = fx.handler()(request(`/site/${name}${query}`));
  expect(response.status).toBe(200);
  return response.text();
}

function banner(body: string): string {
  return text(/<a class="banner[\s\S]*?<\/a>/.exec(body)?.[0] ?? "");
}

/** One bad and four warning checks over two sites. */
function seedProblems(): void {
  seed(A, { errors: 2, blocked: 6, lcpSeconds: 3.2 });
  seed(B, { cached: 40, skipHours: ["2024-01-02T04:00:00Z", "2024-01-02T05:00:00Z"] });
}

const text = (markup: string) =>
  markup
    .replace(/<[^>]*>/g, " ")
    .replace(/\s+/g, " ")
    .trim();

test("R153: a Warning check shows one banner on Traffic and the overview; all Good shows none", async () => {
  // Site A: errors bad, blocked and speed warn. Site B: cache and collection warn. Site C is all Good.
  seedProblems();
  seed("c.example.com");
  const body = await overview("/", [A, B, "c.example.com"]);
  const section = looks(body);
  expect(body.indexOf('id="banners"')).toBeLessThan(body.indexOf('<section id="sites">'));
  // One banner per site with a problem, bad first, each naming its worst check and its share in words.
  const entries = [
    ...section.matchAll(/<li><a class="banner ([a-z]+)" href="([^"]*)">([\s\S]*?)<\/a>\s*<\/li>/g),
  ];
  expect(entries.map((e) => e[1])).toEqual(["bad", "warn"]);
  expect(text(entries[0]?.[3] ?? "")).toBe(
    "Bad example.com Server errors — about 20 in every 1,000 requests",
  );
  expect(text(entries[1]?.[3] ?? "")).toContain("Warning blog.example.com Served by Cloudflare");
  // Each links to the check's section on Health, the range kept (R72).
  expect(entries.map((e) => e[2])).toEqual([
    "/site/example.com?tab=health#check-errors",
    "/site/blog.example.com?tab=health#check-cache",
  ]);
  expect(entries[0]?.[3]).toContain('class="state bad"');
  expect(entries[1]?.[3]).toContain('class="state warn"');
  expect(looks(await overview("/?range=90d"))).toContain(
    'href="/site/example.com?range=90d&amp;tab=health#check-errors"',
  );
  expect(section).not.toContain("c.example.com");

  // The Traffic tab of a Warning site shows the same one banner, above the measures.
  const warned = await site(B);
  expect(warned.match(/<a class="banner /g)).toHaveLength(1);
  expect(warned).toContain('href="/site/blog.example.com?tab=health#check-cache"');
  expect(banner(warned)).toContain("Warning Served by Cloudflare");
  expect(warned.indexOf('class="banner')).toBeLessThan(warned.indexOf("<h2"));

  // With every check Good there is no banner on either page and no section left over.
  fx.close();
  fx = fixture();
  seed(A);
  seed(B);
  const calm = await overview();
  expect(calm).not.toContain('class="banner');
  expect(calm).not.toContain('id="banners"');
  expect(calm).not.toContain("Needs a look");
  expect(await site(A)).not.toContain('class="banner');
});

test("R153: bad outranks warning, and a tie on worst picks the first check in Health order", async () => {
  // Errors are bad, blocked and speed warn: the banner names errors.
  seed(A, { errors: 2, blocked: 6, lcpSeconds: 3.2 });
  expect(banner(await site(A))).toContain("Bad Server errors");
  // Blocked, speed and cache warn: the first in Health order is blocked.
  fx.close();
  fx = fixture();
  seed(A, { blocked: 6, lcpSeconds: 3.2, cached: 40 });
  const tied = await site(A);
  expect(banner(tied)).toContain("Warning Stopped by security rules");
  expect(tied).toContain('href="/site/example.com?tab=health#check-blocked"');
});

test("R153: the banner is not drawn on the path view of the Traffic tab", async () => {
  seed(A, { blocked: 6 });
  expect(await site(A, "?page=%2F")).not.toContain('class="banner');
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
  expect(section).not.toContain("Share served by Cloudflare");
  // What is listed is site B's collection: it stores one hour of a range that is due much longer.
  const entries = [...section.matchAll(/<li>[\s\S]*?<\/li>/g)].map((m) => m[0]);
  expect(entries).toHaveLength(1);
  expect(entries[0]).toContain("blog.example.com");
  expect(entries[0]).toContain("No data for");
});

test("R82: at most three banners show and the rest sit behind a disclosure naming their count", async () => {
  const names = [
    "a.example.com",
    "b.example.com",
    "c.example.com",
    "d.example.com",
    "e.example.com",
  ];
  for (const name of names) seed(name, { errors: 2 });
  const section = looks(await overview("/", names));
  const [shown, rest] = section.split("<details>");
  expect(shown?.match(/<li>/g)).toHaveLength(3);
  expect(rest).toContain("<summary>2 more</summary>");
  expect(rest?.match(/<li>/g)).toHaveLength(2);
  // With three or fewer banners there is no disclosure.
  expect(looks(await overview("/", names.slice(0, 3)))).not.toContain("<details>");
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
    const requests = found.days.reduce((n, d) => n + d.requests, 0);
    expect(found.blocked).toEqual(blocked === 0 ? { requests, blocked: 0 } : { requests, blocked });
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
  // A whole day with no row at all, a gap that starts at 00:00, and a site with nothing stored.
  fx.store.writeHourly(hours(B, "2024-01-01T00:00:00Z", "2024-01-02T00:00:00Z"), undefined);
  fx.store.writeHourly(
    hours(B, "2024-01-03T00:00:00Z", "2024-01-05T00:00:00Z", ["2024-01-04T00:00:00Z"]),
    undefined,
  );
  const firstB = (from: string, to: string) => fx.reading.firstMissingHour(B, ...span(from, to));
  expect(firstB("2024-01-01T00:00:00Z", "2024-01-05T00:00:00Z")).toBe("2024-01-02T00:00:00Z");
  expect(firstB("2024-01-03T00:00:00Z", "2024-01-05T00:00:00Z")).toBe("2024-01-04T00:00:00Z");
  expect(firstB("2024-01-01T00:00:00Z", "2024-01-02T00:00:00Z")).toBeNull();
  expect(firstB("2024-01-01T00:00:00Z", "2024-01-06T00:00:00Z")).toBe("2024-01-02T00:00:00Z");
  expect(firstB("2024-01-03T00:00:00Z", "2024-01-04T00:00:00Z")).toBeNull();
  expect(firstB("2024-01-05T00:00:00Z", "2024-01-08T00:00:00Z")).toBe("2024-01-05T00:00:00Z");
  expect(
    fx.reading.firstMissingHour(
      "never.example.com",
      ...span("2024-01-01T00:00:00Z", "2024-01-09T00:00:00Z"),
    ),
  ).toBe("2024-01-01T00:00:00Z");
});

test("R58: the blocked share counts only the days complete in both breakdowns", () => {
  const day = (n: number) => dayIso(new Date(FIRST_DAY.getTime() + n * DAY_MS));
  const statusDays = (site: string, count: number, offset = 0) => {
    const days = Array.from({ length: count }, (_, i) => ({
      site,
      day: day(offset + i),
      total: 1000,
      sampled: false,
      complete: true,
    }));
    fx.store.writeDaily(
      "status",
      days.map((d) => ({
        site,
        day: d.day,
        other: false,
        value: "200",
        requests: 1000,
        sampled: false,
      })),
      days,
      undefined,
    );
  };
  const securityDays = (site: string, count: number, offset: number, perDay: number) => {
    const days = Array.from({ length: count }, (_, i) => ({
      site,
      day: day(offset + i),
      total: perDay,
      sampled: false,
      complete: true,
    }));
    fx.store.writeSecurityRules(
      "security_rule",
      days.map((d) => ({
        site,
        day: d.day,
        rule: "r",
        action: "block",
        requests: perDay,
        sampled: false,
      })),
      days,
      undefined,
    );
  };
  const blocked = (site: string) => {
    const range = resolveRange({ ok: true, range: "30d" } as never, NOW, null);
    return readChecks(fx.reading, site, range, NOW).find((c) => c.id === "blocked");
  };
  // 28 status days, security on the last 5 at 10%: the 5 shared days read 10%.
  statusDays(A, 28);
  securityDays(A, 5, 23, 100);
  expect(blocked(A)?.rating).toBe("warn");
  expect(blocked(A)?.figure).toBe("10.0%");
  // One status day, 28 security days at 4%: the one shared day reads 4%.
  statusDays(B, 1, 27);
  securityDays(B, 28, 0, 40);
  expect(blocked(B)?.rating).toBe("good");
  expect(blocked(B)?.figure).toBe("4.0%");
  // No shared day: not measured.
  statusDays("c.example.com", 3, 0);
  securityDays("c.example.com", 3, 10, 500);
  expect(blocked("c.example.com")?.rating).toBe("none");
});

/** The markup of one site's row on the overview. */
function rowHtml(body: string, site: string, query = ""): string {
  const start = body.indexOf(`<li><a class="site-row" href="/site/${site}${query}">`);
  const end = body.indexOf("</a></li>", start);
  return start < 0 || end < 0 ? "" : body.slice(start, end);
}

/** The text of one site's row on the overview: tags gone, visually hidden labels kept. */
function rowText(body: string, site: string, query = ""): string {
  return rowHtml(body, site, query)
    .replace(/<[^>]*>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

test("R60: a site row shows the worst state with N to check or All clear", async () => {
  seedProblems();
  const body = await overview();
  // The status counts every check rated warning or bad; the banner names the worst of them.
  expect(banner(body)).toContain("Bad example.com Server errors");
  expect(rowText(body, "example.com")).toContain("3 to check");
  expect(rowText(body, "blog.example.com")).toContain("2 to check");
  const html = /<a class="site-row" href="\/site\/example.com">([\s\S]*?)<\/a>/.exec(body)?.[1];
  // Worst state is bad for the first site, warning for the second.
  expect(html).toContain('class="state bad"');
  expect(rowHtml(body, "blog.example.com")).toContain('class="state warn"');

  fx.close();
  fx = fixture();
  seed(A, { blocked: 6 });
  seed(B);
  const calm = await overview();
  expect(rowText(calm, A)).toContain("1 to check");
  expect(rowText(calm, B)).toContain("All clear");
  expect(rowHtml(calm, B)).toContain('class="state good"');
});

test("R61: a site row shows the 5xx share and LCP, reads no data where none is stored, and links to the site with the range kept", async () => {
  seed(A, { errors: 2, lcpSeconds: 3.2 });
  const body = await overview("/?range=90d");
  const query = "?range=90d";
  expect(rowText(body, A, query)).toContain("Server errors: 2.0%");
  expect(rowText(body, A, query)).toContain("Loading speed: 3.20 s");
  expect(rowText(body, B, query)).toContain("Server errors: no data");
  expect(rowText(body, B, query)).toContain("Loading speed: no data");
  expect(body).toContain('<a class="site-row" href="/site/example.com?range=90d">');
  expect(body).toContain('<a class="site-row" href="/site/blog.example.com?range=90d">');
});

test("R153: the banner's terms are explained on the overview and on Traffic; a check without a share leads with its name", async () => {
  seed(A, { blocked: 6 });
  const explained = (body: string) =>
    /<details class="explain">[\s\S]*?<\/details>/.exec(body)?.[0] ?? "";
  const overviewBanner = looks(await overview());
  expect(overviewBanner).toContain('<details class="explain">');
  const traffic = await site(A);
  for (const part of [explained(overviewBanner), explained(traffic)]) {
    for (const term of ["Warning", "Stopped by security rules", "Requests"]) {
      expect(part).toContain(`<dt>${term}`);
    }
  }
  // A speed warning has no share: the plain name still comes first, then its figure.
  fx.close();
  fx = fixture();
  seed(A, { lcpSeconds: 3.2 });
  expect(banner(await site(A))).toMatch(/^Warning Loading speed — Pages are slow to load: 3.20 s$/);
});
