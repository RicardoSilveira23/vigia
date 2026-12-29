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
import { pageBody } from "./page";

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
        expect(page).toContain(`<div class="big">${formatNumber(series.visits ?? 0)}</div>`);
        const views = series.pageViews ?? 0;
        expect(page).toContain(
          `<p class="pv">${formatNumber(views)} page view${views === 1 ? "" : "s"}</p>`,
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
        expect(page).toContain(
          `<a class="icon-btn" href="${back}" aria-label="Back to ${site.host}">`,
        );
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
    // The last hit sits under the sentence on the phone, in the header on wide screens.
    expect(page).toMatch(/<p class="live ph-only">Last hit [^<]+<\/p><p class="pv">/);
    expect(page).toContain('<p class="live wide-only">Last hit');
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
    expect(page).toContain('<div class="lab">19 Nov – 18 Dec</div>');
    expect(page).toContain('<p class="say">Counted since 15 Dec</p>');
    expect(page).toContain('disabled aria-label="Earlier range"');
    expect(page).not.toContain("Not counted for the whole period before");
  });

  test("R413, R404: Referrers, Campaigns and Countries like a site's lists, with no change", async () => {
    const page = await (await get(pageHref(site.host, "/docs"))).text();
    const body = page.slice(page.indexOf('<div class="site-body">'), page.indexOf("</main>"));
    const headings = [...body.matchAll(/<h2 class="sec-h" id="([^"]*)">([^<]*)<\/h2>/g)];
    expect(headings.map((m) => m.slice(1))).toEqual([
      ["sec-referrer", "Referrers"],
      ["sec-campaign", "Campaigns"],
      ["sec-country", "Countries"],
    ]);
    const view = pageView({ store, timeZone: "UTC", now: NOW }, site.id, "/docs", {
      length: "30d",
    });
    const rows = [
      ...body.matchAll(
        /<li class="brow"><(?:a|span) class="nm[^>]*>([^<]*)<\/(?:a|span)><span class="v">([^<]*)</g,
      ),
    ];
    const { referrer = [], campaign = [], country = [] } = view?.lists ?? {};
    expect(rows.map((m) => m[2])).toEqual(
      [...referrer, ...campaign, ...country].map((row) => formatNumber(row.visits)),
    );
    expect(rows.map((m) => m[1])).toContain("Portugal");
    expect(rows.map((m) => m[1])).toContain("Direct");
    expect(body).not.toContain("%<");
    expect(page).not.toContain("Since ");
  });

  test("R413: a list with nothing in the range is left out, and the body when all are", async () => {
    const quiet = store.addSite("quiet.example.com", NOW - 100 * 86_400_000);
    const kind = { browser: "Firefox", system: "Linux", size: "Laptop", country: "PT" };
    const at = { siteId: quiet.id, at: NOW - 3_600_000, page: "/", referrer: "", campaign: "" };
    store.applyBatch({ hits: [withPairs({ ...at, ...kind, siteVisit: true, pageVisit: true })] });
    const page = await (await get(pageHref(quiet.host, "/"))).text();
    const before = await (await get(pageHref(quiet.host, "/", { length: "7d", back: 1 }))).text();
    store.removeSite(quiet.id);
    expect(page).toContain(">Referrers</h2>");
    expect(page).toContain(">Countries</h2>");
    expect(page).not.toContain("Campaigns");
    expect(before).toContain('<div class="big">0</div>');
    expect(before).not.toContain("site-body");
  });

  test("R416: just after the upgrade every list says since when it counts", async () => {
    const upgraded = openStore(":memory:", { now: () => Date.UTC(2026, 11, 13, 10, 20) });
    const [first] = seedStore(upgraded, { years: 0.3, sites: 1, seed: 3, now: NOW });
    const view = pageView({ store: upgraded, timeZone: "UTC", now: NOW }, first?.id ?? 0, "/", {
      length: "30d",
    });
    upgraded.close();
    if (view === null) throw new Error("no view");
    const body = pageBody(view, null, { length: "30d" }).text;
    for (const title of ["Referrers", "Campaigns", "Countries"]) {
      expect(body).toContain(`>${title} <span class="since">Since 14 Dec</span></h2>`);
    }
  });

  test("R416: a page whose visits in the range all came before its sources were counted says since when", async () => {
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
    const line = (word: string) =>
      `<div class="site-body"><p class="since">Sources are counted ${word} 14 Dec</p></div>`;
    upgraded.applyBatch({ hits: [visit(NOW - 40 * 86_400_000), visit(NOW - 7 * 86_400_000)] });
    // Wholly before that day, and reaching past it with no visit since.
    expect(await read({ length: "30d", back: 1 })).toContain(line("since"));
    expect(await read({ length: "30d" })).toContain(line("since"));
    // On the day of the upgrade no day of sources is whole yet.
    expect(await read({ length: "30d" }, upgradedAt + 3_600_000)).toContain(line("from"));
    // No visits in the range: no lists and no line.
    const none = await read({ length: "7d", back: 3 });
    expect(none).toContain('<div class="big">0</div>');
    expect(none).not.toContain("site-body");
    // With a visit since, the lists say it.
    upgraded.applyBatch({ hits: [visit(NOW - 86_400_000)] });
    const lists = await read({ length: "30d" });
    upgraded.close();
    expect(lists).toContain('<span class="since">Since 14 Dec</span>');
    expect(lists).not.toContain("Sources are counted");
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
      `<small>&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt; &amp; co · ${site.host}</small>`,
    );
    expect(page).not.toContain('<script>alert("x")');
  });
});
