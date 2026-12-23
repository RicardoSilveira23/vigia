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
import { barReading } from "../ui/chart";
import { formatNumber } from "../ui/format";
import { escapeHtml } from "../ui/html";

const NOW = Date.UTC(2026, 11, 18, 14, 5);
const log = createLogger({ write: () => {}, now: () => new Date(NOW) });

let dir: string;
let store: Store;
let site: Site;
let handler: (req: Request) => Promise<Response>;

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), "vigia-page-screen-"));
  store = openStore(join(dir, "store.db"));
  const sites = seedStore(store, { years: 2, sites: 3, seed: 11, now: NOW });
  // The site added first, so every range below is counted.
  site = [...sites].sort((a, b) => a.addedAt - b.addedAt)[0] as Site;
  store.applyBatch({
    hits: [],
    titles: [{ siteId: site.id, page: "/about", title: `<script>alert("x")</script> & co` }],
  });
  handler = createDashboard({
    store,
    timeZone: "UTC",
    now: () => NOW,
    ingestOrigin: "https://count.example.com",
    health: createHealth(
      { storeReachable: () => true, lastHitAt: () => NOW, dropsToday: () => ({}) },
      log,
    ),
    log,
  });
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
        // Each bar's reading names its visits and its page views.
        const readings = [...page.matchAll(/data-b="([^"]*)" data-t="([^"]*)"/g)];
        expect(readings.length).toBe(series.bars.length);
        series.bars.forEach((bar, i) => {
          const want = barReading(bar, range.length, true);
          expect(readings[i]?.[1]).toBe(attr(want.bold));
          expect(readings[i]?.[2]).toBe(attr(want.rest));
          if (bar.visits !== null) expect(want.rest).toContain("page view");
        });
        // Back returns to the site at the same range.
        const back = attr(siteHref(site.host, range));
        expect(page).toContain(
          `<a class="icon-btn" href="${back}" aria-label="Back to ${site.host}">`,
        );
      }
    }
  });

  test("R45: the change line reads the change against the range before", async () => {
    const range = { length: "30d", back: 0 } as const;
    const view = pageView({ store, timeZone: "UTC", now: NOW }, site.id, "/", range);
    const page = await (await get(pageHref(site.host, "/", range))).text();
    const { comparedVisits, previousVisits } = view?.series ?? {};
    const diff = (comparedVisits ?? 0) - (previousVisits ?? 0);
    expect(diff).not.toBe(0);
    const words = `${formatNumber(Math.abs(diff))} ${diff > 0 ? "more" : "fewer"} visits`;
    expect(page).toContain(`</b> · ${words}</p>`);
    // The last hit sits under the change line on the phone, in the header on wide screens.
    expect(page).toMatch(/<p class="live ph-only">Last hit [^<]+<\/p><p class="pv">/);
    expect(page).toContain('<p class="live wide-only">Last hit');
  });

  test("R480, R481, R482: a page of a site added 4 days ago draws a week and says since when", async () => {
    const fresh = store.addSite("fresh.example.com", NOW - 3 * 86_400_000);
    const at = { siteId: fresh.id, at: NOW - 3_600_000, page: "/", referrer: "", campaign: "" };
    const kind = { browser: "Firefox", system: "Linux", size: "Laptop", country: "PT" };
    store.applyBatch({ hits: [withPairs({ ...at, ...kind, siteVisit: true, pageVisit: true })] });
    const page = await (await get(pageHref(fresh.host, "/"))).text();
    store.removeSite(fresh.id);
    expect(page.match(/<g class="b/g)?.length).toBe(7);
    expect(page).toContain('<div class="lab">12 Dec – 18 Dec</div>');
    expect(page).toContain('<p class="chg">visit since 15 Dec</p>');
    expect(page).toContain('disabled aria-label="Earlier range"');
    expect(page).not.toContain("Not counted for the whole period before");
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
