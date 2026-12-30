import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createLogger } from "../../errors/logger";
import { createHealth } from "../../health/health";
import { type CountedHit, openStore, type Store, withPairs } from "../../store";
import { siteAction } from "../routes";
import { createDashboard } from "../server";
import { countryName } from "../ui/lists";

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
  test("R540: where visits come from, pages and countries, then the usual week and the notes", async () => {
    // What opens over the screen stands after it.
    const body = (await page("/sites/example.com")).split("<dialog")[0] ?? "";
    const order = [
      ">Where visits come from</h2>",
      ">Most visited pages</h2>",
      ">Countries</h2>",
      ">A usual week</h2>",
      ">Notes on the graph</h2>",
    ].map((part) => body.indexOf(part));
    expect(order.every((at) => at > 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    expect(body.match(/<h2 /g)?.length).toBe(5);
    // The code and the removal are in the site's settings (R502).
    expect(body).not.toContain("count.js");
    expect(body).not.toContain("/remove");
  });

  test("R540, R518: the first 6 pages stand there by their titles, with a link to them all at the same range", async () => {
    const body = await page("/sites/example.com?r=7d");
    const pages = texts(body, /<span class="nm"><strong>([^<]*)<\/strong>/g);
    expect(pages).toEqual(["About &lt;us&gt;", "Blog", "/c", "/d", "/e", "/f"]);
    expect(body).toContain(
      '<a class="all" data-root href="/pages?site=example.com&amp;r=7d" aria-label="All pages">',
    );
  });

  test("R44, R516: lists sort by visits, then name, with Other last; no referrer is typed or unknown", async () => {
    const body = await page("/sites/example.com");
    const all = await page("/pages?site=example.com");
    const pages = /data-part="pages".*?<\/section>/s.exec(all)?.[0] ?? "";
    expect(texts(pages, /<strong>([^<]*)<\/strong>/g)).toEqual([
      ...["About &lt;us&gt;", "Blog", "/c", "/d", "/e", "/f", "/g", "Other"],
    ]);
    const rows = texts(body, /<b class="nm">([^<]*)</g);
    expect(rows).toEqual(["Typed or unknown", "news.example.com", "Portugal", "Spain"]);
    expect(texts(body, /<span class="count">([^<]+)</g)).toEqual(["18", "10", "23", "5"]);
    expect(texts(body, /<span class="part">([^<]*)</g)).toEqual(["64%", "36%", "82%", "18%"]);
  });

  test("R540: each list has its first six rows, no change, and a link to the whole at the same range", async () => {
    const busy = store.addSite("busy.example.com", NOW - 90 * DAY);
    store.applyBatch({
      hits: ["A", "B", "C", "D", "E", "F", "G", "H"].flatMap((name, i) =>
        many(busy.id, 9 - i, { referrer: `${name}.example.net`, country: `${name}${name}` }),
      ),
    });
    const body = await page("/sites/busy.example.com?r=7d");
    store.removeSite(busy.id);
    const card = (part: string) =>
      new RegExp(`<section [^>]*data-part="${part}".*?</section>`, "s").exec(body)?.[0] ?? "";
    const names = ["A", "B", "C", "D", "E", "F"];
    expect(texts(card("referrer"), /<b class="nm">([^<]*)</g)).toEqual(
      names.map((name) => `${name}.example.net`),
    );
    expect(texts(card("country"), /<b class="nm">([^<]*)</g)).toHaveLength(6);
    for (const [part, label] of [
      ["referrer", "All sources"],
      ["country", "All countries"],
    ] as const) {
      expect(card(part)).toContain('href="/sources?site=busy.example.com&amp;r=7d"');
      expect(card(part)).toContain(`aria-label="${label}"`);
      expect(card(part)).not.toMatch(/class="(?:change|rest)/);
      // A share is of all 44 visits, those of the rows left out included.
      expect(card(part)).toContain('<span class="part">20%</span>');
    }
  });

  test("R525, R512: the range is whole also where counting began inside it, and its pages are not said to be new", async () => {
    const fresh = store.addSite("fresh.example.com", NOW - 20 * DAY);
    store.applyBatch({ hits: [hit(fresh.id, NOW - 9 * DAY), hit(fresh.id, NOW - DAY)] });
    const month = await page("/sites/fresh.example.com");
    const week = await page("/sites/fresh.example.com?r=7d");
    store.removeSite(fresh.id);
    expect(month).toContain("<b>19 Nov – 18 Dec</b>");
    expect(month).toContain('<p class="say">Counted since 28 Nov</p>');
    expect(month).toContain('<span class="count"><b>2</b><small></small></span>');
    expect(week).toContain('<span class="count"><b>1</b><small>the same</small></span>');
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

  test("R541d, R540a: a range without a visit says so, over the usual week, if it had any, and the notes", async () => {
    const parts = (body: string) => texts(body, /<section class="sec[^>]*data-part="([^"]*)"/g);
    const none = await page("/sites/stopped.example.com");
    expect(none).toContain('<p class="empty-list">No visits in these days</p>');
    // Stopped for so long that no day of a week has a visit.
    expect(parts(none)).toEqual(["none", "notes"]);
    // Before the first counted day the graph has nothing either, and the week is that of now.
    const before = await page("/sites/example.com?back=4");
    expect(before).toContain('<p class="empty-list">Nothing was counted in these days</p>');
    expect(parts(before)).toEqual(["none", "week", "notes"]);
  });

  test("R540a: a site too new to have a usual week has no card of one", async () => {
    const fresh = store.addSite("fresh.example.com", NOW - 10 * DAY);
    store.applyBatch({ hits: [hit(fresh.id, NOW - DAY)] });
    const body = await page("/sites/fresh.example.com");
    store.removeSite(fresh.id);
    expect(body).toContain('data-part="country"');
    expect(body).not.toContain("A usual week");
  });

  test("R512: a site with days before the range that are not whole says there is nothing to compare with", async () => {
    const young = store.addSite("young.example.com", NOW - 40 * DAY);
    store.applyBatch({ hits: [hit(young.id, NOW - DAY)] });
    const body = await page("/sites/young.example.com");
    store.removeSite(young.id);
    expect(body).toContain('<p class="say">Nothing earlier to compare with</p>');
    expect(body).not.toContain("data-compare");
  });

  test("R546: a site never hit shows how to start with its code, no figure and no range", async () => {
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
