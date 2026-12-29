import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createLogger } from "../../errors/logger";
import { createHealth } from "../../health/health";
import { type CountedHit, openStore, type Store, withPairs } from "../../store";
import { siteAction } from "../routes";
import { createDashboard } from "../server";
import { countryName, list } from "../ui/lists";

const DAY = 86_400_000;
const NOW = Date.UTC(2026, 11, 18, 14, 5);
const ORIGIN = "http://127.0.0.1:8081";
const INGEST = "https://count.example.com";

let dir: string;
let store: Store;
let handle: (req: Request) => Promise<Response>;
const lines: string[] = [];

function hit(siteId: number, at: number, extra: Partial<CountedHit> = {}): CountedHit {
  return withPairs({
    siteId,
    at,
    page: "/",
    referrer: "",
    campaign: "",
    browser: "Firefox",
    system: "Linux",
    size: "Laptop",
    country: "PT",
    siteVisit: true,
    pageVisit: true,
    ...extra,
  });
}

/** `n` hits of one kind, a minute apart, two days ago. */
const many = (siteId: number, n: number, extra: Partial<CountedHit>) =>
  Array.from({ length: n }, (_, i) => hit(siteId, NOW - 2 * DAY + i * 60_000, extra));

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), "vigia-site-screen-"));
  store = openStore(join(dir, "store.db"));
  const site = store.addSite("example.com", NOW - 90 * DAY);
  const stopped = store.addSite("stopped.example.com", NOW - 90 * DAY);
  store.addSite("new.example.com", NOW - 2 * DAY);
  store.applyBatch({
    hits: [
      // Pages: /b and /c tie on 5 (name decides), Other has the most and still comes last.
      ...many(site.id, 9, { page: "Other" }),
      ...many(site.id, 5, { page: "/c", referrer: "news.example.com" }),
      ...many(site.id, 5, { page: "/b", referrer: "news.example.com", campaign: "launch" }),
      ...many(site.id, 4, { page: "/a", browser: "Chrome", country: "ES" }),
      ...["/d", "/e", "/f", "/g"].flatMap((page) => many(site.id, 1, { page })),
      hit(site.id, NOW - 60_000, { page: "/a", browser: "Chrome", country: "ES" }),
      ...Array.from({ length: 8 }, (_, i) => hit(stopped.id, NOW - (60 + i) * DAY)),
    ],
    titles: [
      { siteId: site.id, page: "/a", title: "About <us>" },
      { siteId: site.id, page: "/b", title: "Blog" },
    ],
  });
  const log = createLogger({ write: (l) => lines.push(l), now: () => new Date(NOW) });
  const health = createHealth(
    { storeReachable: () => true, lastHitAt: () => NOW, dropsToday: () => ({}) },
    log,
  );
  handle = createDashboard({
    store,
    timeZone: "UTC",
    now: () => NOW,
    health,
    log,
    ingestOrigin: INGEST,
  });
});

afterAll(() => {
  store.close();
  rmSync(dir, { recursive: true, force: true });
});

const ask = (path: string, init: RequestInit = {}) =>
  handle(
    new Request(`${ORIGIN}${path}`, {
      ...init,
      headers: { host: "127.0.0.1:8081", ...(init.headers as Record<string, string>) },
    }),
  );

async function page(path: string): Promise<string> {
  const answer = await ask(path);
  expect(answer.status).toBe(200);
  return answer.text();
}

/** The text of each element of a class, in page order, tags removed. */
function texts(body: string, pattern: RegExp): string[] {
  return [...body.matchAll(pattern)].map((m) => (m[1] ?? "").replace(/<[^>]*>/g, ""));
}

describe("a site's screen", () => {
  test("R64: pages, then Referrers, Campaigns, Countries, Screen sizes, Browsers, Systems, then the notes", async () => {
    // What opens over the screen stands after it.
    const body = (await page("/sites/example.com")).split("<dialog")[0] ?? "";
    const order = [
      ">Pages</h2>",
      ">Referrers</h2>",
      ">Campaigns</h2>",
      ">Countries</h2>",
      ">Screen sizes</h2>",
      ">Browsers</h2>",
      ">Systems</h2>",
      ">Notes on the graph</h2>",
    ].map((part) => body.indexOf(part));
    expect(order.every((at) => at > 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    expect(body.match(/<h2 /g)?.length).toBe(8);
    // The code and the removal are in the site's settings (R502).
    expect(body).not.toContain("count.js");
    expect(body).not.toContain("/remove");
  });

  test("R44: lists sort by visits, then name, with Other last; no referrer is Direct", async () => {
    const body = await page("/sites/example.com");
    const pages = texts(body, /<span class="nm"><strong>([^<]*)<\/strong>/g);
    expect(pages).toEqual(["/a", "/b", "/c", "/d", "/e", "/f", "/g", "Other"]);
    const rows = texts(body, /<li class="brow"><(?:a|span) class="nm[^>]*>([^<]*)</g);
    // Referrers, Campaigns, Countries, Screen sizes, Browsers, Systems in turn.
    // Direct (18 visits with no referrer) sorts like any row.
    expect(rows).toEqual([
      "Direct",
      "news.example.com",
      "launch",
      "Portugal",
      "Spain",
      "Laptop",
      "Firefox",
      "Chrome",
      "Linux",
    ]);
    expect(body).toContain('<span class="v">10</span>');
  });

  test("R64: a list with nothing in the range is left out, heading and all", async () => {
    const body = await page("/sites/stopped.example.com?r=12m");
    expect(body).toContain(">Referrers</h2>");
    expect(body).not.toContain(">Campaigns</h2>");
    expect(body).not.toContain("No campaigns in this period");
    expect(body).not.toContain('id="sec-campaign"');
  });

  test("R64: a list longer than six rows says how many more and holds them all in the HTML", async () => {
    const body = await page("/sites/example.com");
    expect(body).toContain('<input class="more-t sr" type="checkbox" id="more-pages">');
    expect(body).toMatch(
      /<label class="more"><input class="more-t sr" type="checkbox" id="more-pages"><span class="m-shut">Show more \(2\)/,
    );
    expect(body).toContain("Show more (2)");
    // The short lists have no toggle.
    expect(body).not.toContain('id="more-referrer"');
  });

  test("R64: a list one row longer than six shows them all: the control would take that row's room", () => {
    const rows = (n: number) =>
      Array.from({ length: n }, (_, i) => ({ name: `Browser ${i}`, visits: 10, pageViews: 10 }));
    expect(list("browser", rows(7)).text).not.toContain("Show more");
    expect(list("browser", rows(8)).text).toContain("Show more (2)");
  });

  test("R64: Other names no one page: drawn as a row, it links nowhere", async () => {
    const body = await page("/sites/example.com");
    expect(body).toMatch(/<div class="row"><span class="nm"><strong>Other<\/strong>/);
    expect(body).not.toContain('href="/sites/example.com/pages/"');
    expect(body).not.toMatch(/<a [^>]*><span class="nm"><strong>Other</);
    // Every other page row is a link to its page.
    expect(body.match(/<a class="row[^"]*" href="\/sites\/example.com\/pages\//g)?.length).toBe(7);
  });

  test("R480, R484: with no change the pages keep no room for one; the range starts where counting did", async () => {
    const list = (flush: string) => new RegExp(`Pages</h2>.*?</div><div class="cards${flush}">`);
    expect(await page("/sites/example.com")).toMatch(list(" flush"));
    const fresh = store.addSite("fresh.example.com", NOW - 20 * DAY);
    store.applyBatch({ hits: [hit(fresh.id, NOW - 9 * DAY), hit(fresh.id, NOW - DAY)] });
    expect(await page("/sites/fresh.example.com?r=7d")).toMatch(list(""));
    const month = await page("/sites/fresh.example.com");
    expect(month).toMatch(list(" flush"));
    // R525, R512: all 30 days are there; counting began on 28 Nov.
    expect(month).toContain("<b>19 Nov – 18 Dec</b>");
    expect(month).toContain('<p class="say">Counted since 28 Nov</p>');
    store.removeSite(fresh.id);
  });

  test("R57, R406: the page with the most new visits is edged and named", async () => {
    const body = await page("/sites/example.com");
    // /a has 5 visits too, but the last came in the running hour: /b rose more.
    expect(body).toMatch(
      /<a class="row hot" href="\/sites\/example.com\/pages\/b"><span class="nm"><strong>\/b<\/strong><small>Blog · Most new visits<\/small>/,
    );
    expect(body).toContain("<strong>/a</strong><small>About &lt;us&gt;</small>");
    expect(body.match(/row hot/g)?.length).toBe(1);
  });

  test("R502, R503: the side list, the sheet and the page of sites hold every site and keep the range", async () => {
    const body = await page("/sites/example.com?r=7d&back=2");
    const side = /data-part="side-sites".*?<\/div>/s.exec(body)?.[0] ?? "";
    expect(texts(side, /<span class="tt"[^>]*>([^<]*)<\/span>/g)).toEqual([
      "All sites",
      "example.com",
      "stopped.example.com",
      "new.example.com",
    ]);
    expect(side).toContain('href="/sites/stopped.example.com?r=7d&amp;back=2"');
    expect(side).toContain(
      'href="/sites/example.com?r=7d&amp;back=2" title="example.com" aria-current="true"',
    );
    // On a phone the site's name opens them.
    expect(body).toContain('class="choose" popovertarget="dialog-sites"');
    const sheet = /<dialog class="dialog" id="dialog-sites".*?<\/dialog>/s.exec(body)?.[0] ?? "";
    for (const list of [sheet, await page("/sites?r=7d&back=2")]) {
      expect(list).toContain('href="/sites/stopped.example.com?r=7d&amp;back=2"');
      expect(list).toContain('href="/?r=7d&amp;back=2"');
    }
  });

  test("R46, R52: complete without inline script or style, every stored name escaped", async () => {
    const body = await page("/sites/example.com");
    expect(body).not.toMatch(/\sstyle=/);
    expect(body).not.toMatch(/<script>/);
    expect(body).not.toContain("<us>");
  });

  test("R541d: a range without a visit says so and lists nothing but the notes", async () => {
    const body = await page("/sites/stopped.example.com");
    expect(body).toContain('<p class="empty-list">No visits in these days</p>');
    expect(body).not.toContain(">Referrers</h2>");
    expect(body).toContain(">Notes on the graph</h2>");
  });

  test("S5: a site never hit shows how to start with its code, no figure and no range", async () => {
    const body = await page("/sites/new.example.com");
    expect(body).toContain('<p class="notice-words">Waiting for the first visit</p>');
    expect(body).toContain(
      `&lt;script defer src=&quot;${INGEST}/<wbr>count.js&quot;&gt;<wbr>&lt;/script&gt;`,
    );
    for (const part of ["hero", "range", "graph"])
      expect(body).not.toContain(`data-part="${part}"`);
  });
});

describe("removing a site", () => {
  test("R50: the site's settings lead to the question, which says what is lost and posts to its own address", async () => {
    const settings = await page("/sites/example.com/settings");
    expect(settings).toContain(">Remove this site</h2>");
    expect(settings).toMatch(/<a class="main-btn bad" href="\/sites\/example\.com\/remove">/);
    const body = await page("/sites/example.com/remove");
    expect(body).toContain("Remove example.com?");
    expect(body).toContain("Vigia deletes every visit it counted here. It cannot be undone.");
    expect(body).toContain('method="post" action="/sites/example.com/remove"');
    expect(body).toContain('data-back href="/sites/example.com/settings">Keep it</a>');
    // Asking removes nothing.
    expect(store.sites().map((s) => s.host)).toContain("example.com");
  });

  test("R51: a cross-origin remove gets 403 and removes nothing", async () => {
    const refused: Record<string, string>[] = [
      { origin: "https://evil.example.net" },
      { origin: "http://127.0.0.1:9999" },
      { origin: "null" },
      { origin: "null", "sec-fetch-site": "cross-site" },
      { origin: ORIGIN, "sec-fetch-site": "same-site" },
      {},
    ];
    for (const headers of refused) {
      const answer = await ask("/sites/stopped.example.com/remove", { method: "POST", headers });
      expect(answer.status).toBe(403);
    }
    expect(store.sites().map((s) => s.host)).toContain("stopped.example.com");
  });

  test("R50: an unknown site is not found", async () => {
    const answer = await ask("/sites/nowhere.example.com/remove", {
      method: "POST",
      headers: { origin: ORIGIN },
    });
    expect(answer.status).toBe(404);
    expect((await ask("/sites/nowhere.example.com/remove")).status).toBe(404);
  });

  test("R547: a same-origin remove deletes the site and its counts, then Overview follows", async () => {
    const id = store.sites().find((s) => s.host === "stopped.example.com")?.id ?? -1;
    const answer = await ask("/sites/stopped.example.com/remove", {
      method: "POST",
      headers: { origin: "null", "sec-fetch-site": "same-origin" },
    });
    expect(answer.status).toBe(303);
    expect(answer.headers.get("location")).toBe("/");
    expect(store.sites().map((s) => s.host)).not.toContain("stopped.example.com");
    expect(store.days({ siteId: id, from: "2026-01-01", to: "2026-12-31" })).toEqual([]);
    expect((await ask("/sites/stopped.example.com")).status).toBe(404);
    expect(lines.some((l) => l.includes("site removed"))).toBe(true);
  });
});

describe("site screen helpers", () => {
  test("R64: a country code reads as its name; anything else as it is", () => {
    expect(countryName("PT")).toBe("Portugal");
    expect(countryName("Other")).toBe("Other");
    expect(countryName("")).toBe("");
  });

  test("R50: only /sites/<host>/remove names a removal", () => {
    const host = "example.com";
    expect(siteAction("/sites/example.com/remove")).toEqual({ host, action: "remove" });
    expect(siteAction("/sites/example.com/marks")).toEqual({ host, action: "mark" });
    expect(siteAction("/sites/example.com/marks/remove")).toEqual({ host, action: "unmark" });
    expect(siteAction("/sites/example.com/remove/x")).toBeNull();
    expect(siteAction("/sites/example.com/marks/remove/x")).toBeNull();
    expect(siteAction("/sites/%E0%A4%A/remove")).toBeNull();
    expect(siteAction("/sites/example.com")).toBeNull();
  });
});
