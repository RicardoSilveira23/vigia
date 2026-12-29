import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createLogger } from "../../errors/logger";
import { createHealth } from "../../health/health";
import { openStore, type Site, type Store, withPairs } from "../../store";
import { pageView, type RangeChoice } from "../queries";
import { pageHref, siteHref } from "../routes";
import { seedStore } from "../seed";
import { createDashboard } from "../server";
import { barReadings } from "../ui/chart";
import { formatNumber } from "../ui/format";
import { escapeHtml } from "../ui/html";
import { share } from "../ui/words";

const NOW = Date.UTC(2026, 11, 18, 14, 5);
const log = createLogger({ write: () => {}, now: () => new Date(NOW) });

let dir: string;
let store: Store;
let site: Site;
let handler: (req: Request) => Promise<Response>;

const dashboard = (of: Store, now = NOW) =>
  createDashboard({
    store: of,
    timeZone: "UTC",
    now: () => now,
    ingestOrigin: "https://count.example.com",
    health: createHealth(
      { storeReachable: () => true, lastHitAt: () => now, dropsToday: () => ({}) },
      log,
    ),
    log,
  });

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), "vigia-page-screen-"));
  store = openStore(join(dir, "store.db"), { now: () => 0 });
  const sites = seedStore(store, { years: 2, sites: 3, seed: 11, now: NOW });
  // The site added first, so every range below is counted.
  site = [...sites].sort((a, b) => a.addedAt - b.addedAt)[0] as Site;
  store.applyBatch({
    hits: [],
    titles: [{ siteId: site.id, page: "/about", title: `<script>alert("x")</script> & co` }],
  });
  handler = dashboard(store);
});

afterAll(() => {
  store.close();
  rmSync(dir, { recursive: true, force: true });
});

const get = (path: string) =>
  handler(new Request(`http://127.0.0.1${path}`, { headers: { host: "127.0.0.1" } }));

const attr = (text: string) => escapeHtml(text);

describe("one page over time", () => {
  const RANGES: Required<RangeChoice>[] = [
    { length: "7d", back: 0 },
    { length: "30d", back: 0 },
    { length: "30d", back: 2 },
    { length: "12m", back: 0 },
  ];

  test("R45, R58: the figures on the screen equal the page's view at every range", async () => {
    for (const path of ["/", "/docs/start", "/contact"]) {
      for (const range of RANGES) {
        const view = pageView({ store, timeZone: "UTC", now: NOW }, site.id, path, range);
        expect(view).not.toBeNull();
        if (view === null) continue;
        const answer = await get(pageHref(site.host, path, range));
        expect(answer.status).toBe(200);
        const page = await answer.text();
        const { series } = view;
        expect(series.visits).not.toBeNull();
        expect(page).toContain(`aria-label="${formatNumber(series.visits ?? 0)}"`);
        const views = series.pageViews ?? 0;
        expect(page).toContain(
          `<span>opened ${formatNumber(views)} time${views === 1 ? "" : "s"}</span>`,
        );
        // R528: each column's reading names its visits and what is usual for the page.
        const readings = [...page.matchAll(/data-name="([^"]*)" data-says="([^"]*)"/g)];
        const want = barReadings({
          range: view.range,
          today: view.today,
          series,
          usual: view.usual,
        });
        expect(readings.map((m) => [m[1], m[2]])).toEqual(
          want.map(({ name, says }) => [attr(name), attr(says)]),
        );
        expect(want.some(({ says }) => says.includes("usual"))).toBe(true);
        // Back returns to the site at the same range.
        const back = attr(siteHref(site.host, range));
        expect(page).toContain(`<a class="round" data-back href="${back}" aria-label="Back">`);
      }
    }
  });

  test("R510, R526: the sentence says the change against the range before, and its button shows those days", async () => {
    const range = { length: "30d", back: 0 } as const;
    const view = pageView({ store, timeZone: "UTC", now: NOW }, site.id, "/", range);
    const page = await (await get(pageHref(site.host, "/", range))).text();
    const { comparedVisits, previousVisits } = view?.series ?? {};
    const diff = (comparedVisits ?? 0) - (previousVisits ?? 0);
    expect(diff).not.toBe(0);
    const words = `${formatNumber(Math.abs(diff))} ${diff > 0 ? "more" : "fewer"}`;
    expect(page).toContain(
      `${words}</b> than <span>the 30 days before</span><button type="button"`,
    );
    expect(page.match(/<svg class="was"/g)).toHaveLength(30);
  });

  test("R515: under the sentence stands the page's part of the site's visits, also without a comparison", async () => {
    const context = { store, timeZone: "UTC", now: NOW };
    const range = { length: "12m", back: 1 } as const;
    for (const [path, choice] of [
      ["/", { length: "30d" }],
      ["/contact", { length: "7d" }],
      ["/docs", range],
    ] as const) {
      const view = pageView(context, site.id, path, choice);
      const part = share(view?.series.visits ?? 0, view?.total.visits ?? 0);
      expect(part).toMatch(/^([1-9]\d?|under 1)%$/);
      const page = await (await get(pageHref(site.host, path, choice))).text();
      expect(page).toContain(`<p>${part} of the visits to ${site.host}</p>`);
    }
    // The first counted year has nothing before it.
    const first = await (await get(pageHref(site.host, "/docs", range))).text();
    expect(first).toContain("Nothing earlier to compare with");
  });

  test("R525, R512, R482: a page of a site added 4 days ago has all 30 days and says since when", async () => {
    const fresh = store.addSite("fresh.example.com", NOW - 3 * 86_400_000);
    const at = { siteId: fresh.id, at: NOW - 3_600_000, page: "/", referrer: "", campaign: "" };
    const kind = { browser: "Firefox", system: "Linux", size: "Laptop", country: "PT" };
    store.applyBatch({ hits: [withPairs({ ...at, ...kind, siteVisit: true, pageVisit: true })] });
    const page = await (await get(pageHref(fresh.host, "/"))).text();
    store.removeSite(fresh.id);
    expect(page.match(/<div class="col[ "]/g)).toHaveLength(30);
    expect(page.match(/<div class="col none/g)).toHaveLength(26);
    expect(page).toContain("<b>19 Nov – 18 Dec</b>");
    expect(page).toContain('<p class="say">Counted since 15 Dec</p>');
    expect(page).toContain('disabled aria-label="Earlier 30 days"');
    expect(page).not.toContain("Not counted for the whole period before");
  });

  test("R413: where visits come from, countries and campaigns as on Sources, with no change", async () => {
    const page = await (await get(pageHref(site.host, "/docs"))).text();
    const body = page.slice(page.indexOf('<div class="sheet'), page.indexOf("</main>"));
    const headings = [...body.matchAll(/<h2 id="([^"]*)">([^<]*)<\/h2>/g)];
    expect(headings.map((m) => m.slice(1))).toEqual([
      ["sec-referrer", "Where visits come from"],
      ["sec-country", "Countries"],
      ["sec-campaign", "Campaign links"],
    ]);
    const view = pageView({ store, timeZone: "UTC", now: NOW }, site.id, "/docs", {
      length: "30d",
    });
    const rows = [
      ...body.matchAll(/<b class="nm">([^<]*)<\/b><\/span><\/span> <span class="count">([^<]*)</g),
    ];
    const { referrer = [], campaign = [], country = [] } = view?.lists ?? {};
    expect(rows.map((m) => m[2])).toEqual(
      [...referrer, ...country, ...campaign].map((row) => formatNumber(row.visits)),
    );
    expect(rows.map((m) => m[1])).toContain("Portugal");
    expect(rows.map((m) => m[1])).toContain("Typed or unknown");
    expect(body).not.toContain('class="change"');
    expect(body).not.toContain(">Direct<");
  });

  test("R413, R541d: a list with nothing in the range is left out; without a visit the sheet says so", async () => {
    const quiet = store.addSite("quiet.example.com", NOW - 100 * 86_400_000);
    const kind = { browser: "Firefox", system: "Linux", size: "Laptop", country: "PT" };
    const at = { siteId: quiet.id, at: NOW - 3_600_000, page: "/", referrer: "", campaign: "" };
    store.applyBatch({ hits: [withPairs({ ...at, ...kind, siteVisit: true, pageVisit: true })] });
    const page = await (await get(pageHref(quiet.host, "/"))).text();
    const before = await (await get(pageHref(quiet.host, "/", { length: "7d", back: 1 }))).text();
    store.removeSite(quiet.id);
    expect(page).toContain(">Where visits come from</h2>");
    expect(page).toContain(">Countries</h2>");
    expect(page).not.toContain("Campaign links");
    expect(before).toContain('data-part="figure" aria-label="0"');
    expect(before).not.toContain("of the visits to");
    expect(before).toContain("No visits in these days");
  });

  test("R513: a page whose visits in the range all came before its sources were counted lists none", async () => {
    const upgradedAt = Date.UTC(2026, 11, 13, 10, 20);
    const upgraded = openStore(":memory:", { now: () => upgradedAt });
    const old = upgraded.addSite("old.example.com", NOW - 100 * 86_400_000);
    const kind = { browser: "Firefox", system: "Linux", size: "Laptop", country: "PT" };
    const visit = (at: number) =>
      withPairs({
        ...{ siteId: old.id, at, page: "/", referrer: "", campaign: "" },
        ...{ ...kind, siteVisit: true, pageVisit: true },
      });
    const read = async (range: RangeChoice, now = NOW) => {
      const url = `http://127.0.0.1${pageHref(old.host, "/", range)}`;
      const request = new Request(url, { headers: { host: "127.0.0.1" } });
      return (await dashboard(upgraded, now)(request)).text();
    };
    upgraded.applyBatch({ hits: [visit(NOW - 40 * 86_400_000), visit(NOW - 7 * 86_400_000)] });
    // Wholly before that day, and reaching past it with no visit since: a figure and no lists.
    for (const body of [
      await read({ length: "30d", back: 1 }),
      await read({ length: "30d" }),
      await read({ length: "30d" }, upgradedAt + 3_600_000),
    ]) {
      expect(body).toContain('data-part="figure" aria-label="1"');
      expect(body).not.toContain('class="sheet');
    }
    expect(await read({ length: "7d", back: 3 })).toContain("No visits in these days");
    // With a visit since, the lists hold it alone, and say no date (I5).
    upgraded.applyBatch({ hits: [visit(NOW - 86_400_000)] });
    const lists = await read({ length: "30d" });
    upgraded.close();
    expect(lists).toMatch(/Typed or unknown<\/b><\/span><\/span> <span class="count">1</);
    expect(lists).not.toContain("Since ");
  });

  test("R52: a source with markup in its name is escaped", async () => {
    const odd = store.addSite("odd.example.com", NOW - 3 * 86_400_000);
    const kind = { browser: "Firefox", system: "Linux", size: "Laptop", country: "PT" };
    const name = "<b>launch</b>";
    const at = { siteId: odd.id, at: NOW - 3_600_000, page: "/", referrer: name, campaign: name };
    store.applyBatch({ hits: [withPairs({ ...at, ...kind, siteVisit: true, pageVisit: true })] });
    const page = await (await get(pageHref(odd.host, "/"))).text();
    store.removeSite(odd.id);
    expect(page).toContain("&lt;b&gt;launch&lt;/b&gt;");
    expect(page).not.toContain(name);
  });

  test("R45: a page the site never counted, or a site that is not listed, is 404", async () => {
    expect((await get(pageHref(site.host, "/nowhere"))).status).toBe(404);
    expect((await get(pageHref(site.host, "/<b>never</b>"))).status).toBe(404);
    expect((await get(pageHref("unknown.example.com", "/"))).status).toBe(404);
  });

  test("R52: a page title with markup is escaped in the title block", async () => {
    const page = await (await get(pageHref(site.host, "/about"))).text();
    expect(page).toContain(
      `<span class="tt">&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt; &amp; co</span>`,
    );
    expect(page).not.toContain('<script>alert("x")');
  });
});
