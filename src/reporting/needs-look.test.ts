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

/** R264: the overview's opening sentence, as the page writes it. */
function sentence(body: string): string {
  return /<p class="sentence">[\s\S]*?<\/p>/.exec(body)?.[0] ?? "";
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

// What a reader sees: a dot's tooltip title is not part of the line.
const text = (markup: string) =>
  markup
    .replace(/<title>[\s\S]*?<\/title>/g, " ")
    .replace(/<[^>]*>/g, " ")
    .replace(/\s+/g, " ")
    .trim();

test("R153, R264: a Warning check shows one banner on Traffic; the overview says it in its sentence, all Good says nothing", async () => {
  // Site A: errors bad, blocked and speed warn. Site B: cache warns. Site C is all Good.
  seedProblems();
  seed("c.example.com");
  const body = await overview("/", [A, B, "c.example.com"]);
  const opening = sentence(body);
  // R264: no banner on the overview; the sentence sits above the site rows and names the worst site once.
  expect(body).not.toContain('class="banner');
  expect(body).not.toContain('id="banners"');
  expect(body.indexOf('class="sentence"')).toBeLessThan(
    body.indexOf('<section id="sites" class="card rows-end">'),
  );
  expect(text(opening)).toContain(
    "example.com and 1 more need a look: server errors, about 20 in every 1,000 requests, 2 more.",
  );
  // The site name is a link to the check's section on Health, the range kept (R72).
  expect(opening).toContain(
    '<a class="look-link" href="/site/example.com?tab=health#check-errors">example.com</a>',
  );
  expect(sentence(await overview("/?range=90d", [A, B, "c.example.com"]))).toContain(
    'href="/site/example.com?range=90d&amp;tab=health#check-errors"',
  );
  expect(opening).not.toContain("c.example.com");

  // The Traffic tab of a Warning site shows the same one banner, above the measures.
  const warned = await site(B);
  expect(warned.match(/<a class="banner /g)).toHaveLength(1);
  expect(warned).toContain('href="/site/blog.example.com?tab=health#check-cache"');
  expect(banner(warned)).toContain("Warning served by Cloudflare");
  expect(warned.indexOf('class="banner')).toBeLessThan(warned.indexOf("<h2"));

  // With every check Good there is no banner on either page and no section left over.
  fx.close();
  fx = fixture();
  seed(A);
  seed(B);
  const calm = await overview();
  expect(calm).not.toContain('class="banner');
  expect(sentence(calm)).not.toContain("need");
  expect(sentence(calm)).not.toContain("<a ");
  expect(calm).not.toContain("Needs a look");
  expect(await site(A)).not.toContain('class="banner');
});

test("R153: bad outranks warning, and a tie on worst picks the first check in Health order", async () => {
  // Errors are bad, blocked and speed warn: the banner names errors.
  seed(A, { errors: 2, blocked: 6, lcpSeconds: 3.2 });
  expect(banner(await site(A))).toContain("Bad server errors");
  // Blocked, speed and cache warn: the first in Health order is blocked.
  fx.close();
  fx = fixture();
  seed(A, { blocked: 6, lcpSeconds: 3.2, cached: 40 });
  const tied = await site(A);
  expect(banner(tied)).toContain("Warning stopped by security rules");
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
  const section = sentence(body);
  expect(section).not.toContain("slow");
  expect(section).not.toContain("erver errors");
  expect(section).not.toContain("served by Cloudflare");
  // R350: site B stores one hour of a range that is due much longer; its missed hours are a note
  // that leads to Collection status, and never a state, so the sentence names nothing.
  expect(section).not.toContain("blog.example.com");
  expect(body).toMatch(/<a class="missed-note" href="\/status">[\d,]+ hours missing<\/a>/);
});

test("R264: with several sites not Good the sentence names the worst one and counts the others", async () => {
  const names = [
    "a.example.com",
    "b.example.com",
    "c.example.com",
    "d.example.com",
    "e.example.com",
  ];
  for (const name of names) seed(name, { errors: 2 });
  const section = sentence(await overview("/", names));
  expect(section.match(/<a /g)).toHaveLength(1);
  expect(text(section)).toContain("a.example.com and 4 more need a look: server errors");
  expect(text(sentence(await overview("/", names.slice(0, 1))))).toContain(
    "a.example.com needs a look: server errors",
  );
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

test("R60: a site row shows the worst state as a shape named by its word", async () => {
  seedProblems();
  const body = await overview();
  // The status counts every check rated warning or bad; the banner names the worst of them.
  expect(text(sentence(body))).toContain("example.com and 1 more need a look: server errors");
  // The row says no count and no sentence: its shape carries the word (R150).
  expect(rowText(body, "example.com")).not.toContain("to check");
  const html = /<a class="site-row" href="\/site\/example.com">([\s\S]*?)<\/a>/.exec(body)?.[1];
  // Worst state is bad for the first site, warning for the second.
  expect(html).toContain('class="state bad" role="img" aria-label="Bad"');
  expect(rowHtml(body, "blog.example.com")).toContain(
    'class="state warn" role="img" aria-label="Warning"',
  );

  fx.close();
  fx = fixture();
  seed(A, { blocked: 6 });
  seed(B);
  const calm = await overview();
  expect(rowHtml(calm, A)).toContain('aria-label="Warning"');
  expect(rowHtml(calm, B)).toContain('class="state good" role="img" aria-label="Good"');
});

test("R155: a site row leaves out the server-error and loading-speed columns and links to the site with the range kept", async () => {
  seed(A, { errors: 2, lcpSeconds: 3.2 });
  const body = await overview("/?range=90d");
  const query = "?range=90d";
  expect(rowText(body, A, query)).not.toContain("Server errors");
  expect(rowText(body, A, query)).not.toContain("Loading speed");
  expect(body).toContain('<a class="site-row" href="/site/example.com?range=90d">');
  expect(body).toContain('<a class="site-row" href="/site/blog.example.com?range=90d">');
});

test("R153: a banner holds no explanation block; a check without a share leads with its name", async () => {
  seed(A, { blocked: 6 });
  expect(sentence(await overview())).not.toContain("explain");
  expect(await site(A)).not.toContain("What is this?");
  // A speed warning has no share: the banner reads its own sentence, first letter in lower case.
  fx.close();
  fx = fixture();
  seed(A, { lcpSeconds: 3.2 });
  expect(banner(await site(A))).toMatch(/^Warning pages are slow to load: 3.20 s Open →$/);
});
