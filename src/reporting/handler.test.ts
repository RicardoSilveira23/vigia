import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { DATASETS } from "../collection";
import { HOUR_MS } from "../collection/window";
import { CSS } from "./assets";
import { escapeHtml } from "./escape";
import { UTC_NOTE } from "./layout";
import { GAP_SOURCES, type ReportingStore } from "./read-store";
import { formatSize } from "./status";
import { statusWord } from "./terms";
import { ALLOWED, type Fixture, fixture, HOSTILE, hours, request, SITES } from "./test-support";

let fx: Fixture;
beforeEach(() => {
  fx = fixture();
});
afterEach(() => fx.close());

async function get(path: string, options?: Parameters<typeof request>[1]) {
  const response = fx.handler()(request(path, options));
  return { response, body: await response.text() };
}

const ROUTES = [
  "/",
  "/site/example.com",
  "/status",
  "/health",
  "/nothing-here",
  "/assets/mark.svg",
];

/** The SVG namespace is an identifier, not a reference: the one string allowed to name a host. */
const SVG_NAMESPACE = 'xmlns="http://www.w3.org/2000/svg"';

/** Inline scripts: those without a `src`. */
function scriptElements(markup: string): number {
  let count = 0;
  new HTMLRewriter()
    .on("script", {
      element(element) {
        if (element.getAttribute("src") === null) count++;
      },
    })
    .transform(new Response(markup));
  return count;
}

async function elementCount(markup: string, selector: string): Promise<number> {
  let count = 0;
  await new HTMLRewriter()
    .on(selector, {
      element() {
        count++;
      },
    })
    .transform(new Response(markup))
    .text();
  return count;
}

const KINDS = ["hourly_totals", "daily_paths"] as const;
const stamp = (iso: string, text: string) => `<time datetime="${iso}">${text}</time>`;

/** The hourly rows of example.com that leave no gap at the fake clock's 12:00. */
function storeWholeHours(): void {
  fx.store.writeHourly(
    hours("example.com", "2024-01-10T00:00:00Z", "2024-01-15T11:00:00Z"),
    undefined,
  );
}

/** The status page of a store with no site to hold rows for, over the given kinds of data. */
async function status(datasets: readonly string[] = KINDS): Promise<string> {
  return fx.handler({ sites: [], datasets })(request("/status")).text();
}

function runAll(
  names: readonly string[],
  overrides: { outcome?: "ok" | "failed"; reason?: string } = {},
) {
  for (const dataset of names) fx.run({ dataset, ...overrides });
}

describe("status page", () => {
  test("R47, R140: the heading names the state; the last and the next copy are times of day in UTC", async () => {
    runAll(KINDS);
    const response = fx.handler({ sites: [], datasets: KINDS })(request("/status"));
    const body = await response.text();
    expect(response.status).toBe(200);
    expect(body).toContain("Collecting normally</h1>");
    expect(body).toContain(
      `Last copy from Cloudflare at ${stamp("2024-01-15T12:00Z", "12:00 UTC")}, the next at ${stamp("2024-01-15T13:00Z", "13:00 UTC")}.`,
    );
    expect(body).toMatch(
      /<header class="overview-header status-header">\s*<a [^>]*href="\/"[^>]*>.*Vigia.*?<\/a>\s*<span class="where">Collection status<\/span>/s,
    );
  });

  test("R47: with no run at all the state is a problem in words, and no time is made up", async () => {
    const body = await status();
    expect(body).toContain("Nothing has been collected yet</h1>");
    expect(body).toContain("No run has copied anything from Cloudflare yet.");
    expect(body).not.toContain("the next");
  });

  test("R47: a last copy over two hours old says collection has stopped", async () => {
    runAll(KINDS);
    await fx.clock.sleep(3 * HOUR_MS);
    const body = await status();
    expect(body).toContain("Collection has stopped</h1>");
    expect(body).toContain(
      `Last copy from Cloudflare at ${stamp("2024-01-15T12:00Z", "12:00 UTC")}.`,
    );
  });

  test("R47: four facts: sites, stored since, store size, and runs in 30 days with how many failed", async () => {
    runAll(KINDS);
    storeWholeHours();
    const body = await fx.handler({ datasets: KINDS })(request("/status")).text();
    expect(body).toContain('<dt>Sites</dt><dd class="big">2</dd>');
    expect(body).toContain(
      `<dt>Stored since</dt><dd class="big">${stamp("2024-01-10", "10 Jan 2024")}</dd>`,
    );
    expect(body).toMatch(/<dt>Store size<\/dt><dd class="big">\d+(\.\d)? (B|kB|MB|GB)<\/dd>/);
    expect(body).toContain(
      '<dt>Runs in 30 days</dt><dd class="big">1</dd><dd class="note">none failed</dd>',
    );
  });

  test("R47: the store size is left out when the store file cannot be read", async () => {
    runAll(KINDS);
    const unreadable = new Proxy(fx.reading, {
      get: (target, key) =>
        key === "storeSize" ? () => null : (Reflect.get(target, key) as unknown),
    }) as ReportingStore;
    const response = fx.handler({ store: unreadable })(request("/status"));
    const body = await response.text();
    expect(response.status).toBe(200);
    expect(body).not.toContain("Store size");
    expect(body).toContain("<dt>Runs in 30 days</dt>");
  });

  test("R47: the store size reads in decimal units", () => {
    expect(formatSize(212_000_000)).toBe("212 MB");
    expect(formatSize(1_540_000)).toBe("1.5 MB");
    expect(formatSize(999)).toBe("999 B");
    expect(formatSize(3_200_000_000)).toBe("3.2 GB");
  });

  test("R129, R130: kinds with nothing wrong fold into one line with their count and a disclosure", async () => {
    runAll(KINDS);
    const body = await status();
    expect(body).toContain("<details>");
    expect(body).toContain("<b>2 kinds of data, all up to date, no gaps</b>");
    expect(body).toContain('<span class="more">Show each<svg class="chev"');
    expect(body).toContain(
      `<li><span class="name">Visits, page views, requests, data served</span><span class="grain quiet">Hourly</span><span class="when quiet">${stamp("2024-01-15T12:00Z", "12:00 UTC")}</span></li>`,
    );
    expect(body).toContain(
      `<li><span class="name">Pages</span><span class="grain quiet">Daily</span><span class="when quiet">${stamp("2024-01-15", "15 Jan")}</span></li>`,
    );
  });

  test("R129: a kind is named in words, never by its stored name", async () => {
    const names = DATASETS.map((d) => d.name);
    runAll(names);
    fx.run({ dataset: "never_run", outcome: "failed", reason: "x" });
    const handler = fx.handler({ sites: [], datasets: [...names, "never_run"] });
    const body = await handler(request("/status")).text();
    const main = /<main>([\s\S]*)<\/main>/.exec(body)?.[1] ?? "";
    for (const name of names) expect(main).not.toContain(name);
    expect(main).not.toContain("never_run");
    for (const word of [
      "Referrers",
      "Speed",
      "Blocked or challenged requests",
      "Paths not found",
      "Watched paths",
    ]) {
      expect(main).toContain(word);
    }
  });

  test("R130: a kind that never ran or whose last run failed does not fold, and is named", async () => {
    fx.run({ dataset: "hourly_totals" });
    fx.run({ dataset: "zone_daily", outcome: "failed", reason: "limits discovery: rate limited" });
    const body = await status(["hourly_totals", "daily_paths", "zone_daily"]);
    expect(body).toContain("Pages: not collected yet and 1 more</h1>");
    expect(body).toContain("<p>Pages: not collected yet.</p>");
    expect(body).toContain("<p>Totals for the whole zone: the last run failed.</p>");
    expect(body).toContain("<b>1 of 3 kinds of data up to date</b>");
    expect(body).toContain('<span class="name">Visits, page views, requests, data served</span>');
    expect(body).not.toMatch(/<span class="name">(Pages|Totals for the whole zone)<\/span>/);
  });

  test("R130: missing hours keep a kind out of the fold and are counted in words", async () => {
    const skipped = ["2024-01-12T05:00:00Z", "2024-01-12T06:00:00Z", "2024-01-13T00:00:00Z"];
    fx.store.writeHourly(
      hours("example.com", "2024-01-10T00:00:00Z", "2024-01-15T11:00:00Z", skipped),
      undefined,
    );
    fx.run({ dataset: "hourly_totals" });
    const handler = fx.handler({ sites: ["example.com"], datasets: ["hourly_totals"] });
    const body = await handler(request("/status")).text();
    expect(body).toContain("Visits, page views, requests, data served: 3 hours missing</h1>");
    expect(body).not.toContain("Not up to date");
    expect(body).not.toContain("<details>");
  });

  test("R130: the heading names the worst problem: a failed run before missing data before a late copy", async () => {
    const skipped = ["2024-01-12T05:00:00Z"];
    fx.store.writeHourly(
      hours("example.com", "2024-01-10T00:00:00Z", "2024-01-15T11:00:00Z", skipped),
      undefined,
    );
    fx.run({ dataset: "hourly_totals" });
    const handler = (names: readonly string[]) =>
      fx
        .handler({ sites: ["example.com"], datasets: names })(request("/status"))
        .text();
    expect(await handler(["hourly_totals"])).toContain(
      "Visits, page views, requests, data served: 1 hour missing</h1>",
    );
    fx.run({ dataset: "zone_daily", outcome: "failed", reason: "x" });
    const both = await handler(["hourly_totals", "zone_daily"]);
    expect(both).toContain("Totals for the whole zone: the last run failed and 1 more</h1>");
    expect(both).toContain("<p>Visits, page views, requests, data served: 1 hour missing.</p>");
  });

  test("R130: a kind the plan refuses on every run is folded and is not a failure; its notice says so", async () => {
    storeWholeHours();
    for (let i = 0; i < 3; i++) {
      fx.run({ dataset: "hourly_totals" });
      fx.run({
        dataset: "daily_paths",
        outcome: "failed",
        reason: "daily_paths cannot be queried: disabled",
      });
    }
    const handler = fx.handler({
      sites: ["example.com"],
      datasets: ["hourly_totals", "daily_paths"],
    });
    const body = await handler(request("/status")).text();
    expect(body).toContain("Collecting normally</h1>");
    expect(body).toContain("<b>2 kinds of data, all up to date, no gaps</b>");
    expect(body).toContain("Not available for example.com");
    expect(body).toContain("The Cloudflare plan does not provide pages.");
    expect(body).toContain('<dd class="big">3</dd><dd class="note">none failed</dd>');
    expect(body).not.toContain("Recent failures");
    expect(body).not.toContain("Not up to date");
  });

  test("R217: the status page folds a plan refusal alike with a code and without one", async () => {
    for (const reason of [
      "V214 daily_paths cannot be queried: disabled",
      "daily_paths cannot be queried: disabled",
    ]) {
      fx.close();
      fx = fixture();
      storeWholeHours();
      for (let i = 0; i < 3; i++) {
        fx.run({ dataset: "hourly_totals" });
        fx.run({ dataset: "daily_paths", outcome: "failed", reason });
      }
      const handler = fx.handler({
        sites: ["example.com"],
        datasets: ["hourly_totals", "daily_paths"],
      });
      const body = await handler(request("/status")).text();
      expect(body).toContain("Collecting normally</h1>");
      expect(body).toContain("The Cloudflare plan does not provide pages.");
      expect(body).not.toContain("Recent failures");
    }
  });

  test("R217: a failure that is not a plan refusal is listed alike with a code and without one", async () => {
    for (const reason of [
      "V200 limits discovery: no answer within 30 s",
      "limits discovery: no answer within 30 s",
    ]) {
      fx.close();
      fx = fixture();
      storeWholeHours();
      fx.run({ dataset: "hourly_totals" });
      fx.run({ dataset: "daily_paths", outcome: "failed", reason });
      const handler = fx.handler({
        sites: ["example.com"],
        datasets: ["hourly_totals", "daily_paths"],
      });
      const body = await handler(request("/status")).text();
      expect(body).toContain("Recent failures");
      expect(body).toContain(reason);
    }
  });

  test("R130: a browser kind the plan refuses on every run is folded, not a failure, and named in the notice", async () => {
    storeWholeHours();
    for (let i = 0; i < 3; i++) {
      fx.run({ dataset: "hourly_totals" });
      fx.run({
        dataset: "browser_referrers",
        outcome: "failed",
        reason: "browser_referrers cannot be queried: disabled",
      });
    }
    const handler = fx.handler({
      sites: ["example.com"],
      datasets: ["hourly_totals", "browser_referrers"],
    });
    const body = await handler(request("/status")).text();
    expect(body).toContain("Collecting normally</h1>");
    expect(body).toContain("<b>2 kinds of data, all up to date, no gaps</b>");
    expect(body).toContain("Not available for example.com");
    expect(body).toContain("Collecting referrers needs Cloudflare Web Analytics on this site.");
    expect(body).toContain('<dd class="big">3</dd><dd class="note">none failed</dd>');
    expect(body).not.toContain("Recent failures");
  });

  test("R129, R130: a zone with nothing stored is told in words, not by its internal key", async () => {
    fx.run({ dataset: "zone_daily" });
    const body = await status(["zone_daily"]);
    expect(body).toContain("Totals for the whole zone: nothing stored yet");
    expect(body).not.toContain("stored for zone");
  });

  test("R47: a run that began before the 30 day cut is not counted", async () => {
    // The first pass has only its second kind inside the window.
    fx.run({ dataset: "hourly_totals" });
    await fx.clock.sleep(30 * 24 * HOUR_MS - 1000);
    fx.run({ dataset: "daily_paths" });
    await fx.clock.sleep(2000);
    runAll(KINDS);
    const body = await status();
    expect(body).toContain('<dd class="big">1</dd>');
  });

  test("R130: a series that stopped counts the hours since, and a site with nothing stored is named", async () => {
    const rows = hours("example.com", "2024-01-10T00:00:00Z", "2024-01-12T02:00:00Z").filter(
      (_row, i) => i % 2 === 0,
    );
    fx.store.writeHourly(rows, undefined);
    fx.run({ dataset: "hourly_totals" });
    const handler = fx.handler({ datasets: ["hourly_totals"] });
    const body = await handler(request("/status")).text();
    expect(body).toMatch(/hours missing; nothing stored for blog\.example\.com<\/h1>/);
  });

  test("R129, R130: a kind unavailable for a site gives that site a notice in words and still folds, as on the board", async () => {
    storeWholeHours();
    const note = "example.com: unavailable (the plan does not provide it)";
    fx.run({ dataset: "hourly_totals" });
    for (const dataset of ["browser_referrers", "browser_vitals", "browser_totals"]) {
      fx.run({ dataset, reason: note });
    }
    const handler = fx.handler({
      sites: ["example.com"],
      datasets: ["hourly_totals", "browser_referrers", "browser_vitals", "browser_totals"],
    });
    const body = await handler(request("/status")).text();
    expect(body).toContain("Not available for example.com");
    expect(body).toContain(
      "Referrers, speed and browser page views need Cloudflare Web Analytics on this site. Everything Cloudflare counts as requests arrive is still collected.",
    );
    expect(body).toContain("Collecting normally</h1>");
    expect(body).toContain("<b>4 kinds of data, all up to date, no gaps</b>");
    expect(body).toContain('<span class="name">Referrers</span>');
  });

  test("R235: the notices use the board's warning banner, not a link, with the title and the sentence in one body", async () => {
    fx.run({ dataset: "hourly_totals" });
    fx.run({ dataset: "zone_daily", outcome: "failed", reason: "limits discovery: rate limited" });
    const body = await status(["hourly_totals", "daily_paths", "zone_daily"]);
    const notice = /<section class="banner warn notice">[\s\S]*?<\/section>/.exec(body)?.[0] ?? "";
    expect(notice).toMatch(/^<section class="banner warn notice"><svg class="state warn"/);
    expect(notice).toContain(
      '<div class="notice-body"><span class="notice-title">Not up to date</span>',
    );
    expect(notice).toContain("<p>Pages: not collected yet.</p>");
    expect(body).not.toContain('class="card notice"');
    expect(body).not.toMatch(/<a [^>]*class="banner/);
    expect(CSS).toContain(".banner { display: flex;");
    expect(CSS).toContain(".look-title, .notice-title { font-weight: var(--weight-strong); }");
  });

  test("R235: the up-to-date fold is a details whose summary is the shared more-row with a chevron", async () => {
    runAll(KINDS);
    const body = await status();
    expect(body).toMatch(
      /<details>\s*<summary class="more-row"><svg class="state good"[^>]*>.*?<\/svg><b>[^<]*<\/b><span class="more">Show each<svg class="chev" viewBox="0 0 10 10"[^>]*><path d="M2 3.5l3 3 3-3"\/><\/svg><\/span><\/summary>/s,
    );
    expect(CSS).toContain("details[open] > summary .chev { rotate: 180deg; }");
    expect(CSS).not.toContain(".status summary .more { color: var(--muted); text-decoration");
  });

  test("R235: the status page keeps the board's column and header: no 880 px rules", async () => {
    expect(CSS).not.toContain("880px");
    expect(CSS).not.toContain("main:has(> .status)");
    expect(CSS).not.toContain("body:has(> main > .status) > footer");
    const body = await status();
    expect(body).toContain('<header class="overview-header status-header">');
    expect(body).toMatch(
      /<span class="where">Collection status<\/span>\s*<a class="btn theme to-dark"/,
    );
    expect(body).toContain('<a class="btn theme to-light"');
    expect(body).not.toContain("switcher");
    expect(body).not.toContain("range-control");
  });

  test("R235: a header without the range control keeps the overview's height, the facts sit two by two on a phone, and a notice is not drawn as a link", () => {
    expect(CSS).toContain(".overview-header { min-height: 59px;");
    expect(CSS).toContain(
      "@media (max-width: 699px) { .status dl.facts { grid-template-columns: repeat(2, minmax(0, 1fr)); } }",
    );
    expect(CSS).toContain("a.banner:hover {");
    expect(CSS).not.toMatch(/^\.banner:hover/m);
    expect(CSS).toContain(".status summary { align-items: flex-start;");
    expect(CSS).toContain(".status details[open] > summary .chev");
  });

  test("R129: no notice when nothing is unavailable", async () => {
    runAll(KINDS);
    const body = await status();
    expect(body).not.toContain("Not available for");
  });

  test("R47, R140: failures come newest first with time, kind in words, what happened and the retry", async () => {
    runAll(KINDS);
    await fx.clock.sleep(HOUR_MS);
    fx.run({ dataset: "hourly_totals" });
    fx.run({
      dataset: "daily_paths",
      outcome: "failed",
      reason: "Cloudflare did not answer in time",
    });
    await fx.clock.sleep(HOUR_MS);
    runAll(KINDS);
    await fx.clock.sleep(HOUR_MS);
    runAll(KINDS, { outcome: "failed", reason: "the token was refused for one run" });
    const body = await status();
    const first = body.indexOf("All: the token was refused for one run");
    const second = body.indexOf("Pages: Cloudflare did not answer in time");
    expect(first).toBeGreaterThan(0);
    expect(second).toBeGreaterThan(first);
    expect(body).toContain(
      `<li><span>${stamp("2024-01-15T15:00Z", "Mon 15 Jan, 15:00 UTC")}</span>`,
    );
    expect(body).toContain('<span class="retried">Not retried yet</span>');
    expect(body).toContain(
      `<span class="retried">Retried ${stamp("2024-01-15T14:00Z", "14:00")}</span>`,
    );
    expect(body).toContain('<dd class="note">2 failed, 1 not retried yet</dd>');
    expect(body).toContain('<dd class="big">4</dd>');
  });

  test("R47: when every failure was retried the facts say so", async () => {
    runAll(KINDS, { outcome: "failed", reason: "x" });
    await fx.clock.sleep(HOUR_MS);
    runAll(KINDS);
    const body = await status();
    expect(body).toContain('<dd class="note">1 failed, retried</dd>');
  });

  test("R47: the list of failures is cut, and says how many more there are", async () => {
    for (let i = 0; i < 13; i++) {
      runAll(KINDS, { outcome: "failed", reason: `failure ${i}` });
      await fx.clock.sleep(HOUR_MS);
    }
    runAll(KINDS);
    const body = await status();
    expect((body.match(/<span class="retried">/g) ?? []).length).toBe(10);
    expect(body).toContain("and 3 earlier in the last 30 days");
    expect(body).toContain("failure 12");
    expect(body).not.toContain("failure 2<");
  });

  test("R47: no failure card when nothing failed", async () => {
    runAll(KINDS);
    const body = await status();
    expect(body).not.toContain("Recent failures");
  });

  test("R52: markup in a failure reason, an unavailable note and a site name is shown as text", async () => {
    fx.run({ dataset: "hourly_totals", outcome: "failed", reason: HOSTILE });
    fx.run({ dataset: "browser_referrers", reason: `${HOSTILE}: unavailable (x)` });
    const handler = fx.handler({
      sites: [HOSTILE],
      datasets: ["hourly_totals", "browser_referrers"],
    });
    const body = await handler(request("/status")).text();
    const shown = escapeHtml(HOSTILE);
    expect(shown).toBe("&lt;script&gt;alert(1)&lt;/script&gt;&quot;&#39;&lt;/title&gt;���");
    expect(body).toContain(`${shown}</span>`);
    expect(body).toContain(`Not available for ${shown}`);
    expect(body).not.toContain("<script");
    expect(body).not.toContain(String.fromCodePoint(0x202e));
    expect(body).not.toContain("\u0000");
    expect(scriptElements(body)).toBe(0);
    // The page keeps one title, one main and one h1: nothing the values held opened an element.
    expect(await elementCount(body, "head > title")).toBe(1);
    expect(await elementCount(body, "main")).toBe(1);
    expect(await elementCount(body, "h1")).toBe(1);
  });

  test("R47: a long reason is cut for display", async () => {
    fx.run({ dataset: "hourly_totals", outcome: "failed", reason: `${"x".repeat(2000)}END` });
    const body = await status();
    expect(body).toContain(`${"x".repeat(500)}...`);
    expect(body).not.toContain("x".repeat(501));
    expect(body).not.toContain("END");
  });

  test("R47: a failure older than 30 days is not counted or listed", async () => {
    fx.run({ dataset: "hourly_totals", outcome: "failed", reason: "long ago" });
    await fx.clock.sleep(31 * 24 * HOUR_MS);
    runAll(KINDS);
    const body = await status();
    expect(body).not.toContain("long ago");
    expect(body).toContain('<dd class="note">none failed</dd>');
  });

  test("R47: every collected dataset has a place to look for its gaps", () => {
    for (const dataset of DATASETS) expect(GAP_SOURCES).toHaveProperty(dataset.name);
  });

  test("R129: every collected dataset has a status word of its own", () => {
    const words = DATASETS.map((dataset) => statusWord(dataset.name));
    expect(new Set(words).size).toBe(words.length);
    expect(words).not.toContain("Other data");
  });

  test("R52: markup in a site name is shown as text on the overview and the site page", async () => {
    const sites = [HOSTILE];
    const handler = fx.handler({ sites });
    const overview = await handler(request("/")).text();
    const shown = escapeHtml(HOSTILE);
    expect(overview).toContain(`>${shown}</span>`);
    expect(overview).toContain(`href="/site/${escapeHtml(encodeURIComponent(HOSTILE))}"`);
    expect(scriptElements(overview)).toBe(0);
    const page = handler(request(`/site/${encodeURIComponent(HOSTILE)}`));
    const body = await page.text();
    expect(page.status).toBe(200);
    expect(body).toContain(`<h1 class="visually-hidden">${shown}</h1>`);
    expect(body).toContain(`<title>${shown} - Vigia</title>`);
    expect(scriptElements(body)).toBe(0);
    expect(await elementCount(body, "head > title")).toBe(1);
  });
});

describe("health", () => {
  test("R48: 200 with the word ok when the last success is under 3 hours old", async () => {
    fx.run({ dataset: "hourly_totals" });
    await fx.clock.sleep(3 * HOUR_MS - 1);
    const { response, body } = await get("/health");
    expect(response.status).toBe(200);
    expect(body).toBe("ok");
  });

  test("R48: 503 with the word stale at 3 hours, and when no run has succeeded", async () => {
    expect((await get("/health")).response.status).toBe(503);
    expect((await get("/health")).body).toBe("stale");
    fx.run({ dataset: "hourly_totals" });
    await fx.clock.sleep(3 * HOUR_MS);
    const late = await get("/health");
    expect(late.response.status).toBe(503);
    expect(late.body).toBe("stale");
    fx.run({ dataset: "hourly_totals", outcome: "failed", reason: "x" });
    expect((await get("/health")).response.status).toBe(503);
  });

  test("R48: the hourly dataset succeeding within 3 hours gives 200 and a body with no site data", async () => {
    fx.run({ dataset: "hourly_totals" });
    await fx.clock.sleep(2 * HOUR_MS);
    const { response, body } = await get("/health");
    expect(response.status).toBe(200);
    for (const site of SITES) expect(body).not.toContain(site);
    expect(body).not.toContain("<");
  });

  test("R48: the hourly dataset failing for over 3 hours gives 503 while another dataset logs ok", async () => {
    fx.run({ dataset: "hourly_totals" });
    for (let i = 0; i < 4; i++) {
      await fx.clock.sleep(HOUR_MS);
      fx.run({ dataset: "hourly_totals", outcome: "failed", reason: "x" });
      fx.run({ dataset: "daily_paths" });
    }
    const { response, body } = await get("/health");
    expect(response.status).toBe(503);
    expect(body).toBe("stale");
  });

  test("R48: no hourly run ever gives 503 even when another dataset has succeeded", async () => {
    fx.run({ dataset: "daily_paths" });
    expect((await get("/health")).response.status).toBe(503);
  });
});

describe("overview links", () => {
  test("R52: a site name with a lone surrogate does not break the overview", async () => {
    const handler = fx.handler({ sites: [`a${String.fromCharCode(0xd800)}b.example.com`] });
    const response = handler(request("/"));
    expect(response.status).toBe(200);
    expect(await response.text()).toContain('href="/site/a%EF%BF%BDb.example.com"');
  });
});

describe("host check", () => {
  test("R50: an unlisted, missing or empty Host gets 421 on every route, without site data", async () => {
    fx.run({ dataset: "hourly_totals" });
    for (const host of ["evil.example.com", null, "", "localhost.", "localhost@evil.example.com"]) {
      for (const path of ROUTES) {
        const { response, body } = await get(path, { host });
        expect(response.status).toBe(421);
        for (const site of SITES) expect(body).not.toContain(site);
        expect(body).not.toContain("hourly_totals");
      }
    }
  });

  test("R50: the check runs before the method check and before routing", async () => {
    const post = await get("/site/example.com", { method: "POST", host: "evil.example.com" });
    expect(post.response.status).toBe(421);
    expect(post.response.headers.get("allow")).toBeNull();
  });

  test("R50: listed hosts pass, with a port, in capitals and in bracket form", async () => {
    for (const host of [
      "localhost",
      "LocalHost:8787",
      "127.0.0.1:1",
      "[::1]:8787",
      "vigia.example.com",
    ]) {
      expect((await get("/", { host })).response.status).toBe(200);
    }
    expect(ALLOWED).toContain("::1");
  });
});

describe("methods", () => {
  test("R51: only GET and HEAD are served; any other method gets 405 with Allow on every route", async () => {
    for (const method of [
      "POST",
      "PUT",
      "DELETE",
      "PATCH",
      "OPTIONS",
      "TRACE",
      "CONNECT",
      "PROPFIND",
    ]) {
      for (const path of ROUTES) {
        const { response } = await get(path, { method });
        expect(response.status).toBe(405);
        expect(response.headers.get("allow")).toBe("GET, HEAD");
      }
    }
  });

  test("R51: HEAD answers with the headers of GET and no body", async () => {
    fx.run({ dataset: "hourly_totals" });
    for (const path of ROUTES) {
      const got = await get(path);
      const head = await get(path, { method: "HEAD" });
      expect(head.response.status).toBe(got.response.status);
      expect(head.body).toBe("");
      expect([...head.response.headers]).toEqual([...got.response.headers]);
      expect(Number(head.response.headers.get("content-length"))).toBe(
        new TextEncoder().encode(got.body).length,
      );
    }
  });

  test("R51: no source file of this module writes to the store", () => {
    const here = import.meta.dir;
    const files = readdirSync(here).filter((f) => f.endsWith(".ts") && !f.endsWith(".test.ts"));
    expect(files).toContain("read-store.ts");
    for (const file of files) {
      if (file === "test-support.ts" || file === "seed.ts") continue;
      const source = readFileSync(join(here, file), "utf8");
      expect(source).not.toMatch(
        /\b(INSERT|UPDATE|DELETE|CREATE|DROP|ALTER|REPLACE\s+INTO|VACUUM|ATTACH)\b/,
      );
      expect(source).not.toMatch(/PRAGMA\s+\w+\s*=/);
      expect(source).not.toMatch(new RegExp(["openStore", "logRun", "write[A-Z]"].join("|")));
    }
  });
});

describe("response headers", () => {
  const CSP = "default-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'";

  function expectHeaders(response: Response): void {
    expect(response.headers.get("content-security-policy")).toBe(CSP);
    expect(response.headers.get("x-content-type-options")).toBe("nosniff");
    expect(response.headers.get("referrer-policy")).toBe("no-referrer");
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.get("content-type")).toMatch(/charset=utf-8/);
    expect(CSP).not.toContain("unsafe-inline");
  }

  test("R53: every route carries the headers, for GET and HEAD", async () => {
    fx.run({ dataset: "hourly_totals" });
    for (const path of [...ROUTES, "/site/unknown.example.com", "/?range=x"]) {
      for (const method of ["GET", "HEAD"]) expectHeaders((await get(path, { method })).response);
    }
  });

  test("R53: error answers carry them too: 400, 404, 405, 421", async () => {
    const answers = [
      await get("/?range=x"),
      await get("/missing"),
      await get("/", { method: "POST" }),
      await get("/", { host: "evil.example.com" }),
    ];
    expect(answers.map((a) => a.response.status)).toEqual([400, 404, 405, 421]);
    for (const { response } of answers) expectHeaders(response);
  });

  test("R53: a failure inside gives a plain 500 with the headers and nothing of the error", async () => {
    const secret = "secret-detail-do-not-print";
    const broken = new Proxy(fx.reading, {
      get(target, key) {
        if (key === "runSummary" || key === "lastSuccessfulRun") {
          return () => {
            throw new Error(secret);
          };
        }
        return Reflect.get(target, key) as unknown;
      },
    }) as ReportingStore;
    const handler = fx.handler({ store: broken });
    for (const path of ["/status", "/health"]) {
      for (const method of ["GET", "HEAD"]) {
        const response = handler(request(path, { method }));
        const body = await response.text();
        expect(response.status).toBe(500);
        expectHeaders(response);
        expect(body).not.toContain(secret);
        expect(body).not.toContain("Error:");
        expect(body).not.toContain(" at ");
      }
    }
  });

  test("R53: a page uses no inline script or style, so the policy needs no exception", async () => {
    for (const path of ["/", "/site/example.com", "/status"]) {
      const { body } = await get(path);
      // A script is allowed only as a same-origin file: never one with a body.
      expect(body).not.toMatch(/<style|\sstyle=|\son[a-z]+=/i);
      expect(body).not.toMatch(/<script(?![^>]*\ssrc="\/assets\/)/i);
      expect(body).not.toMatch(/<script[^>]*>[^<]/i);
    }
  });
});

describe("parameters", () => {
  test("R54: an invalid range gives 400 naming range, without the value", async () => {
    const { response, body } = await get("/?range=%3Cb%3Ebad-value");
    expect(response.status).toBe(400);
    expect(body).toContain("The parameter range is not valid (V301).");
    expect(body).not.toContain("bad-value");
  });

  test("R54: an end before the start gives 400 naming to; a bad date names its parameter", async () => {
    const end = await get("/site/example.com?from=2024-01-10&to=2024-01-09");
    expect(end.response.status).toBe(400);
    expect(end.body).toContain("The parameter to is not valid (V301).");
    const bad = await get("/?from=2024-02-30&to=2024-03-01");
    expect(bad.response.status).toBe(400);
    expect(bad.body).toContain("The parameter from is not valid (V301).");
    expect(bad.body).not.toContain("2024-02-30");
  });

  test("R54: an unknown site gives 404 before the parameters are read, and the name is not echoed", async () => {
    const unknown = await get("/site/nobody.example.org?range=x");
    expect(unknown.response.status).toBe(404);
    expect(unknown.body).not.toContain("nobody");
    for (const path of [
      "/site/%3Cscript%3E",
      "/site/%zz",
      "/site/..%2Fstatus",
      "/site/example.com%2F",
    ]) {
      expect((await get(path)).response.status).toBe(404);
    }
  });

  test("R54: all seven ranges are accepted, and custom dates are shown", async () => {
    for (const range of ["24h", "7d", "30d", "90d", "12m", "all"]) {
      for (const path of ["/", "/site/example.com"]) {
        const { response, body } = await get(`${path}?range=${range}`);
        expect(response.status).toBe(200);
        // R96: a range with a preceding range names it; the range all has none. The range took
        // effect when its link in the range menu is the current one.
        if (range !== "all") expect(body).toContain(" · against ");
        else expect(body).not.toContain(" · against ");
        const label = {
          "24h": "24 hours",
          "7d": "7 days",
          "30d": "30 days",
          "90d": "90 days",
          "12m": "12 months",
          all: "All",
        }[range];
        expect(body).toContain(`aria-current="true">${label}</a>`);
        if (path !== "/") expect(body).toContain('<p class="dates">');
      }
    }
    const custom = await get("/site/blog.example.com?range=custom&from=2024-01-01&to=2024-01-31");
    expect(custom.response.status).toBe(200);
    expect(custom.body).toContain(
      '<time datetime="2024-01-01">1 Jan</time> to <time datetime="2024-01-31">31 Jan 2024</time><span class="against"> · against ',
    );
    expect((await get("/?from=2024-01-01&to=2024-01-31")).body).toContain(
      '<time datetime="2024-01-01">1 Jan</time> to <time datetime="2024-01-31">31 Jan 2024</time><span class="against"> · against ',
    );
    expect((await get("/site/example.com")).body).not.toContain("Range: ");
  });
});

describe("pages", () => {
  test("R40: every page says its days are UTC", async () => {
    for (const path of ["/", "/site/example.com", "/status", "/site/example.com?range=7d"]) {
      const { body } = await get(path);
      expect(body).toContain(UTC_NOTE);
      expect(UTC_NOTE).toContain("UTC");
    }
  });

  test("R44: no response refers to another host", async () => {
    fx.run({ dataset: "hourly_totals" });
    for (const path of [...ROUTES, "/?range=x", "/site/none.example.com"]) {
      for (const status of [get(path), get(path, { host: "evil.example.com" })]) {
        const { response, body } = await status;
        const text = body.replaceAll(SVG_NAMESPACE, "");
        expect(text).not.toMatch(/https?:/i);
        expect(text).not.toContain("//");
        const headers = [...response.headers].map(([k, v]) => `${k}: ${v}`).join("\n");
        expect(headers).not.toMatch(/https?:|\/\//i);
      }
    }
    const overview = (await get("/")).body;
    for (const link of overview.matchAll(/(?:href|src)="([^"]*)"/g)) {
      expect(link[1]).toMatch(/^\/(?!\/)/);
    }
    expect(await elementCount(overview, "img, iframe")).toBe(0);
  });
});
