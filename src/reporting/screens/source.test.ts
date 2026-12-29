// A source's screen through the real handler (P2; R414 to R417): its header, figures, pages and
// links, and what an address typed by hand answers.
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { createLogger } from "../../errors/logger";
import { createHealth } from "../../health/health";
import { classifyCampaign, MAX_CAMPAIGN } from "../../ingest/rules/campaign";
import { type CountedHit, openStore, type PairNames, type Store, withPairs } from "../../store";
import type { RangeChoice } from "../queries";
import { pageHref, siteHref, sourceHref } from "../routes";
import { createDashboard } from "../server";
import { escapeHtml } from "../ui/html";

const DAY = 86_400_000;
const NOW = Date.UTC(2026, 11, 18, 14, 5);
const log = createLogger({ write: () => {}, now: () => new Date(NOW) });

let store: Store;
let siteId: number;
let get: (path: string) => Promise<{ status: number; body: string }>;

function serve(began = 0): void {
  store?.close();
  store = openStore(":memory:", { now: () => began });
  siteId = store.addSite("example.com", NOW - 90 * DAY).id;
  const handle = createDashboard({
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
  get = async (path) => {
    const answer = await handle(
      new Request(`http://127.0.0.1${path}`, { headers: { host: "127.0.0.1" } }),
    );
    return { status: answer.status, body: await answer.text() };
  };
}
beforeEach(() => serve());
afterEach(() => store.close());

type Extra = Partial<Omit<CountedHit, "pairs">> & { pairs?: Partial<PairNames> };
function hit(when: number, { pairs, ...extra }: Extra = {}): CountedHit {
  const base = withPairs({
    siteId,
    at: when,
    page: "/docs",
    referrer: "Google",
    campaign: "",
    browser: "Firefox",
    system: "Linux",
    size: "Laptop",
    country: "PT",
    siteVisit: true,
    pageVisit: true,
    ...extra,
  });
  return { ...base, pairs: { ...base.pairs, ...pairs } };
}

/** The addresses of the rows of a screen's lists, by the name shown. */
const rowLinks = (body: string) =>
  new Map(
    [
      ...body.matchAll(
        /<li class="brow">(?:<a class="nm go" href="([^"]*)">|<span class="nm">)([^<]*)<\/(?:a|span)>/g,
      ),
    ].map((m) => [m[2] ?? "", m[1]?.replaceAll("&amp;", "&") ?? null]),
  );
const main = (body: string) => body.slice(body.indexOf("<main"), body.indexOf("</main>"));

describe("a source's screen", () => {
  test("R414: the header names the source, its kind and its site; then its visits and its pages", async () => {
    store.applyBatch({
      hits: [
        ...Array.from({ length: 3 }, () => hit(NOW - DAY)),
        hit(NOW - DAY, { page: "Other" }),
        hit(NOW - 40 * DAY),
      ],
      titles: [{ siteId, page: "/docs", title: "Documentation" }],
    });
    const { status, body } = await get(sourceHref("example.com", "referrer", "Google"));
    expect(status).toBe(200);
    expect(body).toContain("<title>Google, Vigia</title>");
    expect(body).toContain(
      '<span class="tt">Google</span><span class="under">Referrer · example.com</span></h1>',
    );
    expect(body).toContain(
      '<a class="round" data-back href="/sites/example.com" aria-label="Back">',
    );
    expect(body).toContain(`<body data-screen="source">`);
    expect(body).toContain('data-root href="/sources" aria-current="page"');
    expect(body).toContain('data-part="figure" aria-label="4"');
    expect(body).toContain(
      '<p class="say"><b class="up">3 more</b> than <span>the 30 days before</span>',
    );
    expect(body).toContain('id="sec-pages">Pages it led to</h2>');
    expect(body).toContain(
      `<a class="page-row" href="/sites/example.com/pages/docs"><span class="nm"><strong>Documentation</strong><small>example.com/docs</small>`,
    );
    expect(body).toContain('<div class="page-row"><span class="nm"><strong>Other</strong>');
    // What the frame lacks: the last hit, page views, the lists, the snippet.
    expect(body).not.toContain("Last hit");
    expect(main(body)).not.toMatch(/page view|class="panels"|Snippet|Most new visits|Since/);
  });

  test("R414: a campaign and a country say what they are; a country leads to nothing, so its list is Pages", async () => {
    store.applyBatch({ hits: [hit(NOW - DAY, { campaign: "launch" })] });
    const campaign = await get(sourceHref("example.com", "campaign", "launch"));
    expect(campaign.body).toContain(
      'launch</span><span class="under">Campaign · example.com</span></h1>',
    );
    expect(campaign.body).toContain(">Pages it led to</h2>");
    const country = await get(sourceHref("example.com", "country", "PT"));
    expect(country.body).toContain(
      'Portugal</span><span class="under">Country · example.com</span></h1>',
    );
    expect(country.body).toContain(">Pages</h2>");
    expect(country.body).toContain(
      '<p class="say"><b>1 more</b> than <span>the 30 days before</span>',
    );
  });

  test("R417, R541d: no visits in the range show 0 and say so in place of the pages", async () => {
    store.applyBatch({ hits: [hit(NOW - 60 * DAY)] });
    const { status, body } = await get(
      sourceHref("example.com", "referrer", "Google", { length: "7d" }),
    );
    expect(status).toBe(200);
    expect(body).toContain('data-part="figure" aria-label="0"');
    expect(body).toContain('<p class="empty-list">No visits in these days</p>');
    expect(main(body)).not.toContain('class="cards');
  });

  test("R416: just after an upgrade the list says since when it counts, also when it is empty", async () => {
    serve(Date.UTC(2026, 11, 13, 10, 20));
    store.applyBatch({ hits: [hit(NOW - 20 * DAY), hit(NOW - DAY)] });
    const of = async (range: RangeChoice) =>
      (await get(sourceHref("example.com", "referrer", "Google", range))).body;
    const since = '>Pages it led to <span class="since">Since 14 Dec</span></h2>';
    expect(await of({ length: "30d" })).toContain(since);
    const before = await of({ length: "7d", back: 2 });
    expect(before).toContain(since);
    expect(before).toContain("No pages in these days");
  });

  test("R415: rows of a site and of a page lead to their source at the same range; the rest are text", async () => {
    store.addSite("www.example.org", NOW - 90 * DAY);
    store.applyBatch({
      hits: [
        hit(NOW - DAY, { campaign: "launch" }),
        hit(NOW - DAY, { referrer: "" }),
        hit(NOW - DAY, { referrer: "Other", campaign: "Other", country: "Other" }),
        hit(NOW - DAY, { referrer: "example.org", pairs: { referrer: "www.example.org" } }),
        hit(NOW - DAY, { siteVisit: false, pairs: { referrer: "This site" } }),
      ],
    });
    const range = { length: "7d", back: 0 } as const;
    const site = rowLinks((await get(siteHref("example.com", range))).body);
    expect(Object.fromEntries(site)).toEqual({
      Google: "/sites/example.com/referrer?name=Google&r=7d",
      Direct: "/sites/example.com/referrer?name=Direct&r=7d",
      "example.org": null,
      Other: null,
      launch: "/sites/example.com/campaign?name=launch&r=7d",
      Portugal: "/sites/example.com/country?name=PT&r=7d",
      Laptop: null,
      Firefox: null,
      Linux: null,
    });
    const page = rowLinks((await get(pageHref("example.com", "/docs", range))).body);
    expect(Object.fromEntries(page)).toEqual({
      Google: "/sites/example.com/referrer?name=Google&page=%2Fdocs&r=7d",
      Direct: "/sites/example.com/referrer?name=Direct&page=%2Fdocs&r=7d",
      "www.example.org": null,
      "This site": null,
      Other: null,
      launch: "/sites/example.com/campaign?name=launch&page=%2Fdocs&r=7d",
      Portugal: "/sites/example.com/country?name=PT&page=%2Fdocs&r=7d",
    });
    for (const [name, href] of [...site, ...page]) {
      if (href === null) continue;
      const { status, body } = await get(href);
      expect([name, status]).toEqual([name, 200]);
      expect(body).toContain(
        `<span class="tt">${name === "Direct" ? "Typed or unknown" : name}</span>`,
      );
    }
  });

  test("R415: the back arrow returns to the page or site it was opened from, at the range shown", async () => {
    store.applyBatch({ hits: [hit(NOW - DAY)] });
    const range = { length: "12m", back: 0 } as const;
    const { body } = await get(sourceHref("example.com", "referrer", "Google", range, "/docs"));
    expect(body).toContain(
      '<a class="round" data-back href="/sites/example.com/pages/docs?r=12m" aria-label="Back">',
    );
    // Another range keeps the way back.
    expect(body).toContain(
      'href="/sites/example.com/referrer?name=Google&amp;page=%2Fdocs&amp;r=7d"',
    );
    // A page never counted, or no page at all, is no way back: the site is.
    for (const typed of ["/nowhere", "docs", "//example.net", "javascript:alert(1)", ""]) {
      const answer = await get(
        `/sites/example.com/referrer?name=Google&page=${encodeURIComponent(typed)}`,
      );
      expect(answer.status).toBe(200);
      expect(answer.body).toContain('data-back href="/sites/example.com" aria-label="Back"');
      expect(answer.body).not.toContain("page=");
    }
  });

  test("R415, R52: odd campaign names travel whole, are escaped, and lead back to themselves", async () => {
    const long = "é".repeat(MAX_CAMPAIGN);
    const typed = [
      "..",
      ".",
      "a&b=c&name=d",
      "100%",
      "%2e%2e%2f",
      `"quoted" 'too'`,
      "<img src=x onerror=alert(1)>",
      "лето 2026",
      "夏の🌞",
      "a+b c/d\\e?f#g",
      "javascript:alert(1)",
      "other",
      long,
    ];
    const names = typed.map((name) => {
      const stored = classifyCampaign(`?utm_campaign=${encodeURIComponent(name)}`);
      expect(stored).toBe(name);
      return stored ?? "";
    });
    store.applyBatch({ hits: names.map((campaign) => hit(NOW - DAY, { campaign })) });
    const links = rowLinks((await get("/sites/example.com")).body);
    for (const name of names) {
      const href = links.get(escapeHtml(name));
      expect(href).toBe(sourceHref("example.com", "campaign", name));
      // As a browser resolves it: the name never becomes a part of the path.
      const url = new URL(href ?? "", "http://127.0.0.1");
      expect(url.pathname).toBe("/sites/example.com/campaign");
      expect([...url.searchParams]).toEqual([["name", name]]);
      const { status, body } = await get(`${url.pathname}${url.search}`);
      expect(status).toBe(200);
      expect(body).toContain(`<h1 class="title"><span class="tt">${escapeHtml(name)}</span>`);
      expect(body).toContain(`<title>${escapeHtml(name)}, Vigia</title>`);
      expect(body).not.toContain("<img");
      expect(body).toContain('data-part="figure" aria-label="1"');
    }
  });

  test("R417: an unknown source, a name that leads nowhere or a malformed address is 404", async () => {
    store.addSite("www.example.org", NOW - 90 * DAY);
    store.applyBatch({
      hits: [
        hit(NOW - DAY, { campaign: "launch" }),
        hit(NOW - DAY, { referrer: "Other", campaign: "Other", country: "Other" }),
        hit(NOW - DAY, { referrer: "example.org", pairs: { referrer: "www.example.org" } }),
        hit(NOW - DAY, { pairs: { referrer: "This site" } }),
      ],
    });
    const base = "/sites/example.com";
    for (const path of [
      `${base}/referrer?name=never.example.net`,
      `${base}/referrer?name=launch`,
      `${base}/referrer?name=Direct`,
      `${base}/referrer?name=Other`,
      `${base}/referrer?name=This+site`,
      `${base}/referrer?name=example.org`,
      `${base}/referrer?name=www.example.org`,
      `${base}/referrer?name=example.com`,
      `${base}/campaign?name=Other`,
      `${base}/country?name=Other`,
      `${base}/country?name=Portugal`,
      `${base}/campaign`,
      `${base}/campaign?name=`,
      `${base}/campaign?name=launch&name=launch`,
      `${base}/campaign?name=%E0%A4%A`,
      `${base}/campaign?name=${"x".repeat(5000)}`,
      `${base}/campaign?name=launch%00`,
      `${base}/campaign/?name=launch`,
      `${base}/campaign/launch`,
      `${base}/browser?name=Firefox`,
      `${base}/page?name=%2Fdocs`,
      `/sites/unknown.example.com/campaign?name=launch`,
    ]) {
      const { status, body } = await get(path);
      expect([path, status]).toEqual([path, 404]);
      expect(body).toContain("Nothing is at this address");
    }
    expect((await get(`${base}/campaign?name=launch`)).status).toBe(200);
  });
});
