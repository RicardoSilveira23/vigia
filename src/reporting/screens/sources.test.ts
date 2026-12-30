// Sources through the real handler (R502, R541): where the visits of all sites and of one come from.
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { createLogger } from "../../errors/logger";
import { createHealth } from "../../health/health";
import { type CountedHit, openStore, type Store, withPairs } from "../../store";
import { sourceHref, sourcesHref } from "../routes";
import { createDashboard } from "../server";

const DAY = 86_400_000;
const NOW = Date.UTC(2026, 11, 18, 14, 5);
const log = createLogger({ write: () => {}, now: () => new Date(NOW) });

let store: Store;
let handle: (req: Request) => Promise<Response>;

beforeEach(() => {
  store = openStore(":memory:", { now: () => 0 });
  handle = createDashboard({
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
afterEach(() => store.close());

async function page(path: string): Promise<string> {
  const answer = await handle(
    new Request(`http://127.0.0.1${path}`, { headers: { host: "127.0.0.1" } }),
  );
  expect(answer.status).toBe(200);
  return answer.text();
}

const many = (n: number, siteId: number, at: number, extra: Partial<CountedHit> = {}) =>
  Array.from({ length: n }, () =>
    withPairs({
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
    }),
  );

/** The parts of the sheet in page order: each name and its markup. */
const cards = (body: string) =>
  new Map(
    [...body.matchAll(/<section class="sec[^>]*data-part="([^"]*)".*?<\/section>/gs)].map((m) => [
      m[1] ?? "",
      m[0],
    ]),
  );
/** A card's rows as they read: name, change, visits, share. */
const rows = (card = "") =>
  [...card.matchAll(/<(?:a|div) class="src".*?<\/(?:a|div)>/gs)].map(([row]) =>
    row
      .replace(/<span class="flag.*?<\/span>/gs, "")
      .replace(/<[^>]*>/g, "")
      .replace(/\s+/g, " ")
      .trim(),
  );
/** A band's title, the widths of its parts and its legend. */
const bands = (card = "") =>
  [...card.matchAll(/<div class="band-of"[^>]*><h3>(.*?)<\/h3>(.*?)<\/ul><\/div>/gs)].map((m) => [
    m[1],
    [...(m[2] ?? "").matchAll(/<svg width="([^"]*)"/g)].map((w) => w[1]),
    [...(m[2] ?? "").matchAll(/<li[^>]*>(.*?)<\/li>/g)].map((li) => li[1]?.replace(/<[^>]*>/g, "")),
  ]);

describe("Sources", () => {
  test("R541: of a site, the visits that came from somewhere, then where all of them came from", async () => {
    const site = store.addSite("example.com", NOW - 90 * DAY);
    store.addSite("other.example.com", NOW - 90 * DAY);
    store.applyBatch({
      hits: [
        ...many(6, site.id, NOW - DAY),
        ...many(5, site.id, NOW - DAY, { referrer: "Google", campaign: "launch" }),
        ...many(1, site.id, NOW - DAY, { referrer: "Bing", country: "Unknown", size: "Phone" }),
        ...many(2, site.id, NOW - 32 * DAY, { referrer: "Google" }),
      ],
    });
    const body = await page(sourcesHref("example.com"));
    expect(body).toContain(
      '<p class="label">Visits from links and searches <span>50% of all</span>',
    );
    expect(body).toContain('data-part="figure" aria-label="6"');
    expect(body).toMatch(/<b class="up">4 more<\/b> than <span>the 30 days before</);
    expect(body).not.toContain("new-sites");
    const parts = cards(body);
    // The order of a wide screen; app.css puts the campaigns under their list on a phone.
    expect([...parts.keys()]).toEqual(["referrer", "country", "devices", "campaign"]);
    expect(parts.get("referrer")).toContain(">Where all visits come from</h2>");
    expect(rows(parts.get("referrer"))).toEqual([
      "Typed or unknown 6 more 6 50%",
      "Google 3 more 5 42%",
      "Bing 1 more 1 8%",
    ]);
    expect(rows(parts.get("country"))).toEqual(["Portugal 9 more 11 92%", "Unknown 1 more 1 8%"]);
    // Campaigns are parts of all visits, and say so.
    expect(rows(parts.get("campaign"))).toEqual(["launch 5 more 5 42%"]);
    expect(parts.get("campaign")).toContain('<span class="aside">also counted above</span>');
    expect(bands(parts.get("devices"))).toEqual([
      ["Phone or computer", ["91.67%", "8.33%"], ["Laptop 92%", "Phone 8%"]],
      ["Browsers", ["100%"], ["Firefox 100%"]],
      ["Systems", ["100%"], ["Linux 100%"]],
    ]);
    expect(body).not.toMatch(/>Direct<|\sstyle=/);
  });

  test("R560: a row is known by its source, a country by its code, a band by what it tells apart", async () => {
    const site = store.addSite("example.com", NOW - 90 * DAY);
    store.applyBatch({
      hits: [
        ...many(2, site.id, NOW - DAY, { referrer: "Google" }),
        ...many(1, site.id, NOW - DAY, { country: "Unknown" }),
      ],
    });
    const parts = cards(await page(sourcesHref("example.com")));
    const known = (part: string) =>
      [...(parts.get(part) ?? "").matchAll(/ data-row="([^"]*)"/g)].map(([, name]) => name);
    expect(known("referrer")).toEqual(["Google", "Direct"]);
    expect(known("country")).toEqual(["PT", "Unknown"]);
    expect(known("devices")).toEqual(["size", "browser", "system"]);
  });

  test("R513: over all sites the visits of new sites are said under the figure, not in each row", async () => {
    const old = store.addSite("example.com", NOW - 90 * DAY);
    const app = store.addSite("app.example.com", NOW - 20 * DAY);
    store.applyBatch({
      hits: [
        ...many(5, old.id, NOW - DAY, { referrer: "Google" }),
        ...many(4, app.id, NOW - DAY, { referrer: "Google" }),
        ...many(3, app.id, NOW - DAY, { referrer: "Bing" }),
      ],
    });
    const body = await page(sourcesHref(null));
    expect(body).toContain(
      '<span class="new-sites">and 7 from app.example.com, new on 28 Nov</span>',
    );
    expect(rows(cards(body).get("referrer"))).toEqual(["Google 5 more 9 75%", "Bing new 3 25%"]);
    // With a second new site they are only counted.
    const docs = store.addSite("docs.example.com", NOW - 3 * DAY);
    store.applyBatch({ hits: many(2, docs.id, NOW - DAY, { referrer: "Bing" }) });
    expect(await page(sourcesHref(null))).toContain(">and 9 from 2 new sites</span>");
  });

  test("R541, R519a: a row leads to its source in the same scope and range; Other is text; a country has its flag", async () => {
    const site = store.addSite("example.com", NOW - 90 * DAY);
    store.addSite("other.example.com", NOW - 90 * DAY);
    store.applyBatch({
      hits: [
        ...many(3, site.id, NOW - DAY, { referrer: "Google", campaign: "launch" }),
        ...many(2, site.id, NOW - DAY),
        ...many(1, site.id, NOW - DAY, { referrer: "Other", country: "Other" }),
      ],
    });
    const range = { length: "7d", back: 0 } as const;
    for (const scope of [null, "example.com"]) {
      const parts = cards(await page(sourcesHref(scope, range)));
      const links = [...parts.values()].flatMap((card) =>
        [...card.matchAll(/<a class="src" href="([^"]*)"/g)].map((m) =>
          m[1]?.replaceAll("&amp;", "&"),
        ),
      );
      expect(links).toEqual([
        sourceHref(scope, "referrer", "Google", range),
        sourceHref(scope, "referrer", "Direct", range),
        sourceHref(scope, "country", "PT", range),
        sourceHref(scope, "campaign", "launch", range),
      ]);
      for (const link of links) await page(link ?? "");
      expect(parts.get("referrer")).toMatch(/<div class="src"[^>]*>.*Other/s);
      expect(parts.get("country")?.match(/<span class="flag"/g)).toHaveLength(1);
      expect(parts.get("referrer")).not.toContain('class="flag');
    }
  });

  test("R541c: eight rows, six of the campaigns, then a button for the rest unless only one is left", async () => {
    const site = store.addSite("example.com", NOW - 90 * DAY);
    const named = (n: number, of: (i: number) => Partial<CountedHit>) =>
      Array.from({ length: n }, (_, i) => many(1, site.id, NOW - DAY, of(i))).flat();
    store.applyBatch({
      hits: [
        ...named(9, (i) => ({ referrer: `r${i}.example.net` })),
        ...named(8, (i) => ({ referrer: "r0.example.net", campaign: `c${i}` })),
        ...named(10, (i) => ({ referrer: "r0.example.net", country: `A${"DEFGILMORT"[i]}` })),
      ],
    });
    const parts = cards(await page(sourcesHref("example.com")));
    const button = (part: string) => /<summary>([^<]*)</.exec(parts.get(part) ?? "")?.[1] ?? null;
    expect(rows(parts.get("referrer"))).toHaveLength(9);
    expect(button("referrer")).toBeNull();
    expect(rows(parts.get("campaign"))).toHaveLength(8);
    expect(button("campaign")).toBe("Show 2 more");
    expect(rows(parts.get("country"))).toHaveLength(11);
    expect(button("country")).toBe("Show 3 more");
  });

  test("R541d: a list without a row is left out, and a range without a visit says only that", async () => {
    const site = store.addSite("example.com", NOW - 90 * DAY);
    store.applyBatch({ hits: many(1, site.id, NOW - DAY) });
    const parts = cards(await page(sourcesHref("example.com")));
    expect([...parts.keys()]).toEqual(["referrer", "country", "devices"]);
    // Every visit was typed: none came from a link, and the list says where all did.
    expect(rows(parts.get("referrer"))).toEqual(["Typed or unknown 1 more 1 100%"]);
    const empty = await page(sourcesHref("example.com", { length: "7d", back: 2 }));
    expect(empty).toContain('<p class="empty-list">No visits in these days</p>');
    expect(empty).toContain('data-part="figure" aria-label="0"');
    expect(empty).not.toContain("of all");
    expect(empty).not.toMatch(/class="(?:src|band)"/);
  });

  test("R512: no source of a new site is new, one that only it has is so among older sites", async () => {
    const young = store.addSite("young.example.com", NOW - 9 * DAY);
    store.applyBatch({ hits: many(3, young.id, NOW - DAY, { referrer: "Bing" }) });
    for (const path of [sourcesHref(null), sourcesHref("young.example.com")])
      expect(rows(cards(await page(path)).get("referrer"))).toEqual(["Bing 3 100%"]);
    const old = store.addSite("example.com", NOW - 90 * DAY);
    store.applyBatch({ hits: many(3, old.id, NOW - DAY, { referrer: "Google" }) });
    expect(rows(cards(await page(sourcesHref(null))).get("referrer"))).toEqual([
      "Bing new 3 50%",
      "Google 3 more 3 50%",
    ]);
  });
});
