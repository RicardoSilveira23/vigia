import { afterEach, beforeEach, expect, test } from "bun:test";
import { dayIso, hourIso } from "../collection/store";
import { DAY_MS, HOUR_MS } from "../collection/window";
import { CSS } from "./assets";
import { type Fixture, fixture, request } from "./test-support";

// The fake clock starts at 2024-01-15T12:00:00Z. The default range is 30 days to the end of today;
// the days due are 2023-12-17 up to, not including, 2024-01-14.
const NOW = new Date("2024-01-15T12:00:00Z");
const FIRST_DAY = new Date("2023-12-17T00:00:00Z");
const LAST_DAY = new Date("2024-01-14T00:00:00Z");
const A = "example.com";
const B = "blog.example.com";
const CLEAN = "clean.example.com";

let fx: Fixture;
beforeEach(() => {
  fx = fixture();
});
afterEach(() => fx.close());

interface Spec {
  readonly errors?: number;
  readonly blocked?: number;
  readonly lcpSeconds?: number;
  readonly cached?: number;
  /** Cache percentage of the hours of the last day of the data, 2024-01-15. */
  readonly todayCached?: number;
  readonly skipHours?: readonly string[];
}

/** One site whose every check is good unless `spec` says otherwise; percentages are of 1000 a day. */
function seed(site: string, spec: Spec = {}): void {
  const hourly = [];
  for (let t = FIRST_DAY.getTime(); t < NOW.getTime(); t += HOUR_MS) {
    const hour = hourIso(new Date(t));
    if (spec.skipHours?.includes(hour)) continue;
    hourly.push({
      site,
      hour,
      requests: 50,
      pageViews: 10,
      visits: 5,
      bytes: 1,
      cachedRequests:
        (((hour >= "2024-01-15" ? spec.todayCached : undefined) ?? spec.cached ?? 80) * 50) / 100,
    });
  }
  fx.store.writeHourly(hourly, undefined);
  const rows = [];
  const rules = [];
  const vitals = [];
  const days = [];
  const blocked = Math.round(((spec.blocked ?? 0) * 1000) / 100);
  for (let t = FIRST_DAY.getTime(); t <= LAST_DAY.getTime(); t += DAY_MS) {
    const day = dayIso(new Date(t));
    const errors = Math.round(((spec.errors ?? 0) * 1000) / 100);
    rows.push({ site, day, other: false, value: "200", requests: 1000 - errors, sampled: false });
    if (errors > 0)
      rows.push({ site, day, other: false, value: "500", requests: errors, sampled: false });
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
    days.map((d) => ({ ...d, total: blocked })),
    undefined,
  );
  fx.store.writeBrowserVitals(
    "browser_vitals",
    vitals,
    days.map((d) => ({ ...d, total: 0 })),
    undefined,
  );
}

/** One site with a bad and two warning checks, one with two warnings, and one with none. */
function seedAll(): void {
  seed(A, { errors: 2, blocked: 6, lcpSeconds: 3.2 });
  seed(B, { cached: 40, skipHours: ["2024-01-02T04:00:00Z", "2024-01-02T05:00:00Z"] });
  seed(CLEAN);
  fx.run({ dataset: "hourly_totals" });
}

async function get(site: string, query = ""): Promise<string> {
  const handler = fx.handler({ sites: [A, B, CLEAN] });
  const response = handler(request(`/site/${site}${query}`));
  expect(response.status).toBe(200);
  return response.text();
}

const TABS = ["traffic", "pages", "health"] as const;
const text = (markup: string) =>
  markup
    .replace(/<svg[\s\S]*?<\/svg>/g, "")
    .replace(/<[^>]*>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
const tabBar = (body: string) => /<nav aria-label="Tabs">[\s\S]*?<\/nav>/.exec(body)?.[0] ?? "";

test("R151: a site has Traffic, Pages, Health; Health carries the worst check's shape", async () => {
  seedAll();
  const label = (page: string) => /<a [^>]*>Health[\s\S]*?<\/a>/.exec(tabBar(page))?.[0] ?? "";
  for (const tab of TABS) {
    const bar = tabBar(await get(A, `?tab=${tab}`));
    expect(bar.match(/<a /g)).toHaveLength(3);
    expect(text(bar)).toStartWith("Traffic Pages Health");
    expect(bar.match(/aria-current/g)).toHaveLength(1);
    // Bad, warning and good: a square, a triangle and no shape (nothing to check).
    expect(label(await get(A, `?tab=${tab}`))).toContain('<svg class="state bad"');
    expect(label(await get(B, `?tab=${tab}`))).toContain('<svg class="state warn"');
    expect(label(await get(CLEAN, `?tab=${tab}`))).not.toContain("<svg");
  }
  expect(tabBar(await get(A, "?tab=health"))).toContain(
    'href="/site/example.com?tab=health" aria-current="page"',
  );
  // The shapes are the state marks: a square for bad, a triangle for warning.
  expect(label(await get(A))).toContain('<rect x=".5" y=".5" width="9" height="9" />');
  expect(label(await get(B))).toContain('<path d="M5 .5 9.5 9.5h-9z" />');
  // The status line and the breadcrumb are gone from a site page.
  const page = await get(A);
  expect(page).not.toContain("status-line");
  expect(page).not.toContain('aria-label="Breadcrumb"');
});

const VIEWS: Readonly<Record<(typeof TABS)[number], readonly string[]>> = {
  // R151: the former Visitors lists follow the Traffic figures.
  traffic: ["traffic", "referrers", "countries", "client-classes", "user-agents"],
  pages: ["pages", "watched"],
  health: [
    "checks",
    "errors",
    "status",
    "paths-404",
    "paths-5xx",
    "bots",
    "blocked",
    "blocked-paths",
    "speed",
    "bytes",
    "cache-ratio",
    "cache-status",
    "vitals",
  ],
};

test("R64: each tab renders its own views and only those, and Traffic is the default", async () => {
  seedAll();
  for (const tab of TABS) {
    const body = await get(A, `?tab=${tab}`);
    for (const [owner, ids] of Object.entries(VIEWS)) {
      for (const id of ids) {
        expect(body.includes(`<section id="${id}">`)).toBe(owner === tab);
      }
    }
  }
  expect(await get(A)).toBe(await get(A, "?tab=traffic"));
  // Three tabs as links with the tab in the address; the current one is marked.
  const bar = tabBar(await get(A, "?tab=pages"));
  expect(bar.match(/<a /g)).toHaveLength(3);
  expect(bar).toContain('href="/site/example.com?tab=pages" aria-current="page"');
  expect(bar.match(/aria-current/g)).toHaveLength(1);
});

test("R67: the Health tab has one card per check and its label carries the worst state", async () => {
  seedAll();
  const body = await get(A, "?tab=health");
  const cards = [...body.matchAll(/<li class="check" id="check-(\w+)">([\s\S]*?)<\/li>/g)];
  expect(cards.map((c) => c[1])).toEqual(["errors", "blocked", "speed", "cache", "collection"]);
  const by = Object.fromEntries(cards.map((c) => [c[1], text(c[2] ?? "")]));
  // The cards read the rating the status line reads: name, word, figure, what it counts, more.
  expect(by.errors).toStartWith("Server errors Bad 2.0%");
  expect(by.errors).toContain("Peak 2.0% on 17 Dec 2023");
  expect(by.blocked).toStartWith("Stopped by security rules Warning 6.0%");
  expect(by.blocked).toContain("requests stopped by security rules in the range");
  expect(by.speed).toStartWith("Loading speed Warning 3.20 s");
  expect(by.speed).toContain("Good up to 2.5 s, Bad above 4 s");
  expect(by.cache).toStartWith("Served by Cloudflare Good 80.0%");
  expect(by.collection).toStartWith("Data collection Good none missing");
  expect(by.collection).toContain("Last successful run");
  expect(cards[0]?.[2]).toContain('class="state bad"');
  expect(cards[0]?.[2]).toContain('<svg class="spark"');
  expect(cards[4]?.[2]).toContain('<a href="/status">');
  const other = await get(B, "?tab=health");
  expect(text(other)).toContain("Served by Cloudflare Warning 40.0%");
  expect(text(other)).toContain("Lowest day: 40.0% on");
  expect(text(other)).toContain("First hour without data: 2 Jan 2024, 04:00 UTC");
  // The label carries the worst state mark and the count as text, on every tab.
  const label = (page: string) => /<a [^>]*>Health[\s\S]*?<\/a>/.exec(tabBar(page))?.[0] ?? "";
  for (const tab of TABS) {
    const bad = label(await get(A, `?tab=${tab}`));
    expect(bad).toContain('class="state bad" role="img" aria-label="Bad"');
    expect(text(bad)).toBe("Health");
    const warn = label(await get(B, `?tab=${tab}`));
    expect(warn).toContain('class="state warn" role="img" aria-label="Warning"');
    expect(text(warn)).toBe("Health");
    expect(label(await get(CLEAN, `?tab=${tab}`))).not.toContain("<svg");
  }
});

test("R67: a check that is not measured shows its card with not measured and the reason", async () => {
  const body = await get(A, "?tab=health");
  const errors = /<li class="check" id="check-errors">([\s\S]*?)<\/li>/.exec(body)?.[1] ?? "";
  expect(text(errors)).toStartWith("Server errors Not measured no data stored");
  expect(errors).not.toContain("<svg");
});

test("R54: an unknown or repeated tab gets 400 naming tab", async () => {
  seedAll();
  const handler = fx.handler({ sites: [A, B, CLEAN] });
  for (const query of [
    "tab=x",
    "tab=",
    "tab=Health",
    "tab=pages&tab=health",
    "tab=pages&tab=pages",
  ]) {
    const response = handler(request(`/site/${A}?${query}`));
    expect(response.status).toBe(400);
    const body = await response.text();
    expect(body).toContain("The parameter tab is not valid.");
    expect(body).not.toContain("Health");
  }
  const hostile = handler(request(`/site/${A}?tab=%3Cscript%3E`));
  expect(hostile.status).toBe(400);
  expect(await hostile.text()).not.toContain("script");
  expect(handler(request("/site/unknown.example.com?tab=x")).status).toBe(404);
});

const hrefs = (markup: string) => [...markup.matchAll(/href="([^"]*)"/g)].map((m) => m[1]);

test("R72: tab links keep the range and range links keep the tab", async () => {
  seedAll();
  const week = await get(A, "?range=7d&tab=pages");
  expect(hrefs(tabBar(week))).toEqual([
    "/site/example.com?range=7d",
    "/site/example.com?range=7d&amp;tab=pages",
    "/site/example.com?range=7d&amp;tab=health",
  ]);
  const range = /<nav aria-label="Range">[\s\S]*?<\/nav>/.exec(week)?.[0] ?? "";
  // The range choice is a form that keeps the tab; the step link keeps the tab and sets the range.
  expect(hrefs(range)).toEqual([
    "/site/example.com?range=7d&amp;end=2024-01-08&amp;tab=pages",
    "/site/example.com?range=24h&amp;tab=pages",
    "/site/example.com?range=7d&amp;tab=pages",
    "/site/example.com?tab=pages",
    "/site/example.com?range=90d&amp;tab=pages",
    "/site/example.com?range=12m&amp;tab=pages",
    // The menu below 700 px holds the six named ranges.
    "/site/example.com?range=24h&amp;tab=pages",
    "/site/example.com?range=7d&amp;tab=pages",
    "/site/example.com?tab=pages",
    "/site/example.com?range=90d&amp;tab=pages",
    "/site/example.com?range=12m&amp;tab=pages",
    "/site/example.com?range=all&amp;tab=pages",
  ]);
  expect(week).toContain('<input type="hidden" name="tab" value="pages">');
  // The default range and the default tab add nothing; a custom range keeps its dates.
  expect(hrefs(tabBar(await get(A)))).toEqual([
    "/site/example.com",
    "/site/example.com?tab=pages",
    "/site/example.com?tab=health",
  ]);
  expect(await get(A)).not.toContain('name="tab"');
  const custom = await get(A, "?range=custom&from=2024-01-01&to=2024-01-10&tab=health");
  expect(hrefs(tabBar(custom))[2]).toBe(
    "/site/example.com?range=custom&amp;from=2024-01-01&amp;to=2024-01-10&amp;tab=health",
  );
  expect(custom).toContain('<input type="hidden" name="tab" value="health">');
});

/** The title and the tab bar, with what changes from tab to tab taken out. */
function skeleton(body: string): { frame: string; bar: string; header: string } {
  const plain = (s: string) => s.replace(/ href="[^"]*"/g, "").replace(/ aria-current="page"/g, "");
  return {
    frame: plain(/<main>[\s\S]*?<\/h1>/.exec(body)?.[0] ?? ""),
    bar: plain(tabBar(body)),
    // R76, R152: the header keeps its structure; only targets, the chosen option and the hidden fields change.
    header: plain(/<header[\s\S]*?<\/header>/.exec(body)?.[0] ?? "")
      .replace(/ aria-current="true"/g, "")
      .replace(/ aria-disabled="true"/g, "")
      .replace(/ selected/g, "")
      .replace(/<summary>[\s\S]*?<\/summary>/g, "<summary></summary>")
      .replace(/<input type="hidden"[^>]*>\n/g, "")
      .replace(/ value="\d{4}-\d{2}-\d{2}"/g, ' value=""'),
  };
}

test("R76: the tab bar is the same markup on every tab and range but for the current marker and link targets", async () => {
  seedAll();
  const first = skeleton(await get(A));
  expect(first.bar).not.toBe("");
  expect(first.frame).not.toBe("");
  expect(first.header).toContain('class="switcher"');
  for (const tab of TABS) {
    for (const range of ["7d", "30d", "90d"]) {
      const next = skeleton(await get(A, `?range=${range}&tab=${tab}`));
      expect(next.bar).toBe(first.bar);
      expect(next.frame).toBe(first.frame);
      expect(next.header).toBe(first.header);
    }
  }
});

test("R67: the cache series reaches the current day on a range that starts mid-day", async () => {
  seed(A, { cached: 80, todayCached: 10 });
  for (const range of ["24h", "7d"]) {
    const body = await get(A, `?range=${range}&tab=health`);
    expect(text(body)).toContain("Lowest day: 10.0% on 15 Jan 2024");
  }
});

test("R67: a complete day with nothing blocked is a zero in the Blocked series, not a gap", async () => {
  seed(CLEAN);
  const body = await get(CLEAN, "?tab=health");
  const card = /<li class="check" id="check-blocked">([\s\S]*?)<\/li>/.exec(body)?.[1] ?? "";
  expect(card).toMatch(/<path class="now" d="M/);
});

test("R67: the last successful run reads as a date and minutes", async () => {
  seedAll();
  const body = text(await get(CLEAN, "?tab=health"));
  expect(body).toMatch(/Last successful run: \d{1,2} [A-Z][a-z]{2} \d{4}, \d{2}:\d{2} UTC /);
});

test("R152: the header holds mark, switcher, presets, steps, tabs and Share view; presets collapse below 700 px into one button", async () => {
  seedAll();
  const body = await get(A, "?range=7d&tab=pages");
  const header = /<header class="site-header">[\s\S]*?<\/header>/.exec(body)?.[0] ?? "";
  expect(body.match(/<header/g)).toHaveLength(1);
  // In order: the mark linking to the overview, the switcher, the range with its steps, the tabs, Share view.
  const at = (needle: string) => header.indexOf(needle);
  expect(header).toStartWith(
    '<header class="site-header">\n<a class="brand" href="/?range=7d"><svg class="mark"',
  );
  expect(at('class="switcher"')).toBeGreaterThan(at('<svg class="mark"'));
  expect(at('<nav aria-label="Range">')).toBeGreaterThan(at('class="switcher"'));
  expect(at('<nav aria-label="Tabs">')).toBeGreaterThan(at('<nav aria-label="Range">'));
  expect(at("data-share")).toBeGreaterThan(at('<nav aria-label="Tabs">'));
  // The title is not above the tabs: the dates line opens the page.
  expect(body).toMatch(/<main>\n<h1 class="visually-hidden">example.com<\/h1>\n<p class="dates">/);
  // The switcher lists every configured site and marks the current one; a button serves pages without script.
  const switcher = /<form class="switcher"[\s\S]*?<\/form>/.exec(header)?.[0] ?? "";
  expect(switcher).toContain('action="/site/example.com"');
  expect(switcher).toContain('<input type="hidden" name="range" value="7d">');
  expect(switcher).toContain('<input type="hidden" name="tab" value="pages">');
  expect([...switcher.matchAll(/<option value="([^"]*)"/g)].map((m) => m[1])).toEqual([
    A,
    B,
    CLEAN,
  ]);
  expect(switcher).toContain(`<option value="${A}" selected>`);
  expect(switcher).toContain('<button type="submit">Show</button>');
  // The presets are five links, the chosen one marked; the steps flank them.
  const presets = /<div class="presets"[\s\S]*?<\/div>/.exec(header)?.[0] ?? "";
  expect([...presets.matchAll(/>([^<]+)<\/a>/g)].map((m) => m[1])).toEqual([
    "24h",
    "7d",
    "30d",
    "90d",
    "12m",
  ]);
  expect(presets.match(/aria-current/g)).toHaveLength(1);
  expect(presets).toContain(
    '<a href="/site/example.com?range=7d&amp;tab=pages" aria-label="7 days" aria-current="true">7d</a>',
  );
  const range = /<nav aria-label="Range">[\s\S]*?<\/nav>/.exec(header)?.[0] ?? "";
  expect(at('class="step earlier"')).toBeLessThan(at('<div class="presets"'));
  expect(range.indexOf('class="step later"')).toBeGreaterThan(range.indexOf("</details>"));
  // Below 700 px the presets give way to one button between the steps, with the dates under its name; from 700 px they show.
  expect(range).toContain('<details class="range-menu">');
  expect(range).toContain('<span class="range-name">Last 7 days');
  expect(range).toContain('<span class="range-dates">');
  expect(CSS).toMatch(/^\.presets \{ display: none;/m);
  expect(CSS).toMatch(
    /@media \(min-width: 700px\) \{[\s\S]*\.presets \{ display: flex;[\s\S]*\.range-menu \{ display: none; \}/,
  );
  // No custom-dates control.
  expect(header).not.toContain("Custom");
  expect(header).not.toContain('type="date"');
  // Share view is a link to the page's own address; with script it copies the address instead.
  expect(header).toContain(
    '<a class="btn share" href="/site/example.com?range=7d&amp;tab=pages" data-share>',
  );
  // The switcher sends the site; the answer is the chosen site with the range and tab kept.
  const handler = fx.handler({ sites: [A, B, CLEAN] });
  const moved = handler(request(`/site/${A}?site=${B}&range=7d&tab=pages`));
  expect(moved.status).toBe(302);
  expect(moved.headers.get("location")).toBe(`/site/${B}?range=7d&tab=pages`);
  // The measure is kept too, and the mark keeps the range (R72).
  const bytes = await get(A, "?range=7d&measure=bytes");
  expect(bytes).toContain('<input type="hidden" name="measure" value="bytes">');
  expect(bytes).toContain(
    '<header class="site-header">\n<a class="brand" href="/?range=7d&amp;measure=bytes">',
  );
  const sent = handler(request(`/site/${A}?site=${B}&range=7d&measure=bytes`));
  expect(sent.headers.get("location")).toBe(`/site/${B}?range=7d&measure=bytes`);
  // A name that is no configured site changes nothing.
  expect(handler(request(`/site/${A}?site=nope.example.com`)).status).toBe(200);
});

test("R151: tab=visitors — a visitors link redirects to traffic with its parameters", async () => {
  const handler = fx.handler({ sites: [A, B, CLEAN] });
  const moved = handler(request(`/site/${A}?tab=visitors&range=7d`));
  expect(moved.status).toBe(302);
  expect(moved.headers.get("location")).toBe(`/site/${A}?tab=traffic&range=7d`);
  const kept = handler(
    request(`/site/${A}?range=custom&from=2024-01-01&to=2024-01-10&tab=visitors&measure=bytes`),
  );
  expect(kept.status).toBe(302);
  expect(kept.headers.get("location")).toBe(
    `/site/${A}?range=custom&from=2024-01-01&to=2024-01-10&tab=traffic&measure=bytes`,
  );
  // The address it leads to answers, and an unknown site is still 404 before anything else.
  expect(handler(request(moved.headers.get("location") ?? "")).status).toBe(200);
  expect(handler(request("/site/unknown.example.com?tab=visitors")).status).toBe(404);
  // A repeated tab stays a bad request (R54).
  expect(handler(request(`/site/${A}?tab=visitors&tab=pages`)).status).toBe(400);
  expect(handler(request("/?tab=visitors&range=7d")).headers.get("location")).toBe(
    "/?tab=traffic&range=7d",
  );
});
