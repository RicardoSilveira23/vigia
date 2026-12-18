import { afterEach, beforeEach, expect, test } from "bun:test";
import { dayIso, hourIso } from "../collection/store";
import { DAY_MS, HOUR_MS } from "../collection/window";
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
    // Bad, warning and good: a dot in the state's colour, and no dot when there is nothing to check.
    expect(label(await get(A, `?tab=${tab}`))).toContain('<svg class="state bad"');
    expect(label(await get(B, `?tab=${tab}`))).toContain('<svg class="state warn"');
    expect(label(await get(CLEAN, `?tab=${tab}`))).not.toContain("<svg");
  }
  expect(tabBar(await get(A, "?tab=health"))).toContain(
    'href="/site/example.com?tab=health" aria-current="page"',
  );
  // The dot is the state mark, named by its state.
  expect(label(await get(A))).toContain('class="state bad"');
  expect(label(await get(B))).toContain('class="state warn"');
  // The status line and the breadcrumb are gone from a site page.
  const page = await get(A);
  expect(page).not.toContain("status-line");
  expect(page).not.toContain('aria-label="Breadcrumb"');
});

const VIEWS: Readonly<Record<(typeof TABS)[number], readonly string[]>> = {
  // R161, R162, R164: the lists under the Traffic chart.
  traffic: ["traffic", "top-pages", "referrers", "countries", "hours"],
  pages: ["pages"],
  health: ["watched", "blocked", "served"],
};

test("R64: each tab renders its own views and only those, and Traffic is the default", async () => {
  seedAll();
  for (const tab of TABS) {
    const body = await get(A, `?tab=${tab}`);
    for (const [owner, ids] of Object.entries(VIEWS)) {
      for (const id of ids) {
        // R165, R167: the watched paths are a section of Health only; the Pages tab is the ranked list.
        const shown = owner === tab;
        expect(new RegExp(`<(section|details) id="${id}"[ >]`).test(body)).toBe(shown);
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

const hlCards = (body: string) =>
  [...body.matchAll(/<div id="check-(\w+)" class="card hl-check hl-(\w+)">([\s\S]*?)<\/div>/g)].map(
    (c) => ({ id: c[1], rating: c[2], text: text(c[3] ?? "") }),
  );

const goodRows = (body: string) =>
  [...body.matchAll(/<li id="check-(\w+)" class="hl-grow">([\s\S]*?)<\/li>/g)].map((c) => ({
    id: c[1],
    text: text(c[2] ?? ""),
    bars: (c[2] ?? "").includes('class="hl-days"'),
  }));

test("R280: the Health tab has a card for each check that is not Good, Bad before Warning, and one list of the Good ones with their count", async () => {
  seedAll();
  const body = await get(A, "?tab=health");
  const cards = hlCards(body);
  expect(cards.map((c) => `${c.id}:${c.rating}`)).toEqual([
    "errors:bad",
    "speed:warn",
    "blocked:warn",
    "watched:none",
  ]);
  const by = Object.fromEntries(cards.map((c) => [c.id, c]));
  // Each card reads the rating the status line reads: word, name, term, value, the count in words; no card is a link.
  expect(by.errors?.text).toStartWith(
    "Bad Server errors (status 500 to 599) 2.0% About 20 in every 1,000 requests",
  );
  expect(by.errors?.rating).toBe("bad");
  expect(by.blocked?.text).toStartWith(
    "Warning Blocked or challenged (security actions) 6.0% About 60 in every 1,000 requests were stopped.",
  );
  expect(by.speed?.text).toStartWith("Warning Loading speed (LCP) 3.2 s");
  // The Good checks are rows of one list titled with their count, after the cards.
  const rows = goodRows(body);
  expect(rows.map((r) => r.id)).toEqual(["notFound", "responsiveness", "visualStability", "cache"]);
  expect(body).toContain("<h2>4 good</h2>");
  expect(body.indexOf('class="hl-checks"')).toBeLessThan(body.indexOf('id="checks-good"'));
  expect(rows.find((r) => r.id === "cache")?.text).toBe(
    "Good Served from cache (cache hit share) 80%",
  );
  expect(rows.find((r) => r.id === "notFound")?.text).toStartWith(
    "Good Pages not found (status 404)",
  );
  // Not found and the browser-measured checks have figures per day; the cache check has none.
  expect(rows.find((r) => r.id === "notFound")?.bars).toBe(true);
  expect(rows.find((r) => r.id === "cache")?.bars).toBe(false);
  expect(body).toContain('class="state bad"');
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

test("R166: a check that is not measured shows its card with not measured and the reason", async () => {
  const body = await get(A, "?tab=health");
  const errors = hlCards(body).find((c) => c.id === "errors");
  expect(errors?.text).toStartWith(
    "Not measured Server errors (status 500 to 599) Not measured No data stored.",
  );
  expect(errors?.rating).toBe("none");
});

test("R167 (amended): the sections follow the cards in one order, most telling first, and only the path lists share a row", async () => {
  seedAll();
  const body = await get(A, "?tab=health");
  const order = [
    'class="hl-checks"',
    'id="checks-good"',
    "requests in the range",
    "<h2>Pages not found",
    "<h2>Server errors",
    'id="watched"',
    'id="blocked"',
    "Who is asking",
    'id="served"',
  ];
  expect(body).not.toContain("hl-trio");
  expect(body.match(/class="hl-pair"/g)).toHaveLength(1);
  const at = order.map((needle) => body.indexOf(needle));
  expect(at.every((i) => i >= 0)).toBe(true);
  expect(at).toEqual([...at].sort((a, b) => a - b));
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
    expect(body).toContain("The parameter tab is not valid (V301).");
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
  const range =
    /<nav class="range in-head" aria-label="Range">[\s\S]*?<\/nav>/.exec(week)?.[0] ?? "";
  // The ranges and the steps keep the tab and set the range.
  expect(hrefs(range)).toEqual([
    "/site/example.com?range=7d&amp;end=2024-01-07&amp;tab=pages",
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
    // The Health tab's visible heading stands in for the hidden site name, so the frame is read without it.
    frame: plain(/<main[^>]*>[\s\S]*?<p class="dates"/.exec(body)?.[0] ?? "").replace(
      /<h1 class="visually-hidden">[^<]*<\/h1>\n/,
      "",
    ),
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

test("R365, R366: the header holds the mark, the switcher, the range and the icon buttons, share then theme, with the tabs under it; the share menu is a disclosure", async () => {
  seedAll();
  const body = await get(A, "?range=7d&tab=pages");
  const header = /<header class="band top">[\s\S]*?<\/header>/.exec(body)?.[0] ?? "";
  expect(body.match(/<header/g)).toHaveLength(1);
  // In order: the mark linking to Sites with the range kept, the slash, the switcher, the range, the tools, then the tabs.
  const at = (needle: string) => header.indexOf(needle);
  expect(header).toStartWith(
    '<header class="band top">\n<div class="bar">\n<a class="brand wide" href="/?range=7d"><svg class="mark"',
  );
  expect(at('<span class="slash wide"')).toBeGreaterThan(at('<svg class="mark"'));
  expect(at('class="switcher"')).toBeGreaterThan(at('<span class="slash wide"'));
  expect(at('<nav class="range in-head" aria-label="Range">')).toBeGreaterThan(
    at('class="switcher"'),
  );
  expect(at('<span class="tools">')).toBeGreaterThan(at('<nav class="range in-head"'));
  expect(at('<details class="menu share-menu">')).toBeGreaterThan(at('<span class="tools">'));
  expect(at('class="ib theme to-dark"')).toBeGreaterThan(at("</details>"));
  expect(at('<nav aria-label="Tabs">')).toBeGreaterThan(at('class="ib theme to-light"'));
  expect(header.match(/class="ib theme /g)).toHaveLength(2);
  // The share menu: a summary that names it, then Copy link (the page itself) and Download CSV.
  const menu = /<details class="menu share-menu">[\s\S]*?<\/details>/.exec(header)?.[0] ?? "";
  expect(menu).toContain('<summary class="ib" aria-label="Share or download"><svg');
  expect(menu).toMatch(
    /<a class="copy" href="\/site\/example.com\?range=7d&amp;tab=pages"><svg [^>]*>.*?<\/svg>Copy link<\/a>/,
  );
  expect(menu).toMatch(
    /<a class="csv" href="\/site\/example.com\?range=7d&amp;tab=pages&amp;format=csv" download><svg [^>]*>.*?<\/svg>Download CSV<\/a>/,
  );
  // The title is not above the tabs: the dates line opens the page.
  expect(body).toMatch(
    /<main id="main" tabindex="-1">\n<h1 class="visually-hidden">example.com<\/h1>\n<p class="dates">/,
  );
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
  // No custom-dates control.
  expect(header).not.toContain("Custom");
  expect(header).not.toContain('type="date"');
  // The footer holds when the figures were updated and Collection status, and no control of the header.
  const footer = /<footer>[\s\S]*?<\/footer>/.exec(body)?.[0] ?? "";
  expect(footer).not.toContain("theme");
  expect(footer).not.toContain("format=csv");
  expect(footer).toContain('<a href="/status">Collection status</a>');
  // The switcher sends the site; the answer is the chosen site with the range and tab kept.
  const handler = fx.handler({ sites: [A, B, CLEAN] });
  const moved = handler(request(`/site/${A}?site=${B}&range=7d&tab=pages`));
  expect(moved.status).toBe(302);
  expect(moved.headers.get("location")).toBe(`/site/${B}?range=7d&tab=pages`);
  // The measure is kept too, and the mark keeps the range (R72).
  const speed = await get(A, "?range=7d&measure=speed");
  expect(speed).toContain('<input type="hidden" name="measure" value="speed">');
  expect(speed).toContain('<a class="brand wide" href="/?range=7d&amp;measure=speed">');
  const sent = handler(request(`/site/${A}?site=${B}&range=7d&measure=speed`));
  expect(sent.headers.get("location")).toBe(`/site/${B}?range=7d&measure=speed`);
  // A name that is no configured site changes nothing.
  expect(handler(request(`/site/${A}?site=nope.example.com`)).status).toBe(200);
});

test("R365: each control is in the page once at each width: a copy for one width only is hidden at the others by its class", async () => {
  seedAll();
  // The classes that hide a copy, and the widths they hide it at (the style sheet's last rules).
  const page = await get(A, "?tab=health");
  const view = await get(A, "?page=%2F");
  // Below 700 px: the switcher is the title and the mark, the slash and the tabs give way; the bar sits at the bottom.
  expect(page).toContain('<a class="brand wide"');
  expect(page).toContain('<span class="slash wide"');
  expect(page).toMatch(/<form class="switcher" /);
  expect(page).toContain('<nav class="tabbar narrow" aria-label="Sections">');
  // On one page's view the phone's title is the link back with the site's name; the switcher is for wider windows.
  expect(view).toMatch(/<form class="switcher wide" /);
  expect(view).toMatch(
    /<a class="back title narrow" href="\/site\/example.com\?tab=pages"><svg [^>]*>.*?<\/svg>example.com<\/a>/,
  );
  // One share menu and one theme button at every width.
  for (const body of [page, view]) {
    expect(body.match(/<details class="menu share-menu">/g)).toHaveLength(1);
    expect(body.match(/<a class="ib theme to-dark"/g)).toHaveLength(1);
    expect(body.match(/<nav aria-label="Tabs">/g)).toHaveLength(1);
    expect(body.match(/aria-label="Sections"/g)).toHaveLength(1);
    // The range twice: in the header from 1024 px, in its row below.
    expect(body.match(/<nav class="range in-head" aria-label="Range">/g)).toHaveLength(1);
    expect(body.match(/<nav class="range in-row" aria-label="Range">/g)).toHaveLength(1);
  }
  // The style sheet hides each copy by display, so assistive technology does not find it either.
  const { CSS } = await import("./assets");
  expect(CSS).toContain(
    '@media (max-width: 699px) { .wide, nav[aria-label="Tabs"] { display: none !important; } }',
  );
  expect(CSS).toContain("@media (min-width: 700px) { .narrow { display: none !important; } }");
  expect(CSS).toContain("@media (max-width: 1023px) { nav.in-head { display: none; } }");
  expect(CSS).toContain("@media (min-width: 1024px) { nav.in-row { display: none; } }");
  expect(CSS).not.toMatch(/\.(wide|narrow|in-head|in-row)[^{}]*\{[^}]*visually-hidden/);
});

test("R363: from a site's pages the bottom bar leads to that site's tabs with the range kept; Health carries the state's shape", async () => {
  seedAll();
  const bar = (body: string) =>
    /<nav class="tabbar narrow" aria-label="Sections">[\s\S]*?<\/nav>/.exec(body)?.[0] ?? "";
  const pages = bar(await get(A, "?range=7d&tab=pages"));
  expect(hrefs(pages)).toEqual([
    "/?range=7d",
    "/site/example.com?range=7d",
    "/site/example.com?range=7d&amp;tab=pages",
    "/site/example.com?range=7d&amp;tab=health",
  ]);
  expect(text(pages)).toBe("Sites Traffic Pages Health");
  expect(pages.match(/aria-current="page"/g)).toHaveLength(1);
  expect(pages).toMatch(/<a href="[^"]*tab=pages" aria-current="page">/);
  // One page's view is a part of Pages.
  expect(bar(await get(A, "?page=%2F"))).toMatch(/<a href="[^"]*tab=pages" aria-current="page">/);
  // The state's shape: bad, warning, and none when all is well.
  expect(bar(await get(A))).toContain('<svg class="state bad"');
  expect(bar(await get(B))).toContain('<svg class="state warn"');
  expect(bar(await get(CLEAN))).not.toContain('class="state');
});

test("R151: tab=visitors — a visitors link redirects to traffic with its parameters", async () => {
  const handler = fx.handler({ sites: [A, B, CLEAN] });
  const moved = handler(request(`/site/${A}?tab=visitors&range=7d`));
  expect(moved.status).toBe(302);
  expect(moved.headers.get("location")).toBe(`/site/${A}?tab=traffic&range=7d`);
  const kept = handler(
    request(`/site/${A}?range=custom&from=2024-01-01&to=2024-01-10&tab=visitors&measure=speed`),
  );
  expect(kept.status).toBe(302);
  expect(kept.headers.get("location")).toBe(
    `/site/${A}?range=custom&from=2024-01-01&to=2024-01-10&tab=traffic&measure=speed`,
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

test("R151: each tab has a title of its own, naming the tab and the site (WCAG 2.4.2)", async () => {
  seedAll();
  const title = (page: string) => /<title>([^<]*)<\/title>/.exec(page)?.[1] ?? "";
  expect(title(await get(A))).toBe(`Traffic · ${A} - Vigia`);
  expect(title(await get(A, "?tab=pages"))).toBe(`Pages · ${A} - Vigia`);
  expect(title(await get(A, "?tab=health"))).toBe(`Health · ${A} - Vigia`);
});

test("R237: the first stop of the keyboard on every page skips to the main content (WCAG 2.4.1)", async () => {
  seedAll();
  // The Traffic tab's figure sits in the band above the range row: the skip lands on it, not past it.
  for (const [page, target] of [
    [await get(A), '<section class="band figure" id="figure" tabindex="-1"'],
    [await get(A, "?tab=health"), '<main id="main" tabindex="-1">'],
    [
      await (await fx.handler({ sites: [A] })(request("/"))).text(),
      '<main id="main" tabindex="-1">',
    ],
  ] as const) {
    const body = page.slice(page.indexOf("<body>"));
    const first = /<(?:a|button|input|select|summary|textarea)\b[^>]*>[^<]*/.exec(body)?.[0] ?? "";
    const id = /id="([^"]+)"/.exec(target)?.[1];
    expect(first).toBe(`<a class="skip" href="#${id}">Skip to content`);
    expect(body).toContain(target);
    expect(body.indexOf(target)).toBeLessThanOrEqual(body.indexOf("<main"));
  }
});
