// A source's screen through the real handler (P2; R414 to R417): its header, figures, pages and
// links, and what an address typed by hand answers.
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { createLogger } from "../../errors/logger";
import { createHealth } from "../../health/health";
import { classifyCampaign, MAX_CAMPAIGN } from "../../ingest/rules/campaign";
import { type CountedHit, openStore, type PairNames, type Store, withPairs } from "../../store";
import { pageHref, sourceHref, sourcesHref } from "../routes";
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
        /<(?:a class="src" href="([^"]*)"|div class="src")[^>]*>.*?<b class="nm">([^<]*)<\/b>/g,
      ),
    ].map((m) => [m[2] ?? "", m[1]?.replaceAll("&amp;", "&") ?? null]),
  );
/** The words under the figure and its label: what the panel says of the source. */
const label = (body: string) =>
  /<p class="label">(.*?)<\/p>/.exec(body)?.[1]?.replace(/<[^>]*>/g, "");
const main = (body: string) => body.slice(body.indexOf("<main"), body.indexOf("</main>"));

describe("a source's screen", () => {
  test("R414: the header names the source and its site; then its visits, their part of all, and its pages", async () => {
    store.applyBatch({
      hits: [
        ...Array.from({ length: 3 }, () => hit(NOW - DAY)),
        hit(NOW - DAY, { page: "Other" }),
        ...Array.from({ length: 4 }, () => hit(NOW - DAY, { referrer: "" })),
        hit(NOW - 40 * DAY),
      ],
      titles: [{ siteId, page: "/docs", title: "Documentation" }],
    });
    const { status, body } = await get(sourceHref("example.com", "referrer", "Google"));
    expect(status).toBe(200);
    expect(body).toContain("<title>Google, Vigia</title>");
    expect(body).toContain(
      '<span class="tt">Google</span><span class="under">example.com</span></h1>',
    );
    expect(body).toContain(
      '<a class="round" data-back href="/sites/example.com" aria-label="Back">',
    );
    expect(body).toContain(`<body data-screen="source">`);
    expect(body).toContain('data-root href="/sources" aria-current="page"');
    expect(body).toContain('data-part="figure" aria-label="4"');
    expect(label(body)).toBe("Visits from Google 50% of all");
    expect(body).toContain(
      '<p class="say"><b class="up">3 more</b> than <span>the 30 days before</span>',
    );
    expect(body).toContain('id="sec-pages">Pages visited</h2>');
    expect(body).toContain(
      `<a class="page-row" href="/sites/example.com/pages/docs" data-days="${"0 ".repeat(28)}3 0"><span class="nm"><strong>Documentation</strong><small>example.com/docs</small>`,
    );
    expect(body).toMatch(/<div class="page-row"[^>]*><span class="nm"><strong>Other<\/strong>/);
    // What the frame lacks: the last hit, page views, the lists, the snippet.
    expect(body).not.toContain("Last hit");
    expect(main(body)).not.toMatch(/page view|class="panels"|Snippet|Most new visits|Since/);
  });

  test("R414, R516: the figure says what it counts of a campaign, a country and what has no name", async () => {
    store.applyBatch({
      hits: [hit(NOW - DAY, { campaign: "launch" }), hit(NOW - DAY, { referrer: "", country: "" })],
    });
    const of = async (kind: "referrer" | "campaign" | "country", name: string) =>
      (await get(sourceHref("example.com", kind, name))).body;
    const country = await of("country", "PT");
    expect(label(country)).toBe("Visits from Portugal 50% of all");
    expect(country).toContain('<p class="say"><b>1 more</b> than <span>the 30 days before</span>');
    expect(label(await of("campaign", "launch"))).toBe("Visits from this campaign 50% of all");
    const typed = await of("referrer", "Direct");
    expect(label(typed)).toBe("Visits with no known link 50% of all");
    expect(typed).toContain('<span class="tt">Typed or unknown</span>');
  });

  test("R519a: a country has its flag before its name, and no other source has one", async () => {
    store.applyBatch({ hits: [hit(NOW - DAY), hit(NOW - DAY, { country: "Unknown" })] });
    const heading = async (kind: "referrer" | "country", name: string) =>
      /<header.*?<\/h1>/.exec((await get(sourceHref("example.com", kind, name))).body)?.[0] ?? "";
    expect(await heading("country", "PT")).toMatch(/<span class="flag" .*<svg.*Portugal</);
    const unknown = await get(sourceHref("example.com", "country", "Unknown"));
    expect(await heading("country", "Unknown")).toMatch(/<span class="flag no unknown".*Unknown</);
    expect(label(unknown.body)).toBe("Visits from an unknown country 50% of all");
    expect(await heading("referrer", "Google")).not.toContain("flag");
  });

  test("R502: over all sites it lists the sites it led to, each opening it there, then the pages", async () => {
    const other = store.addSite("docs.example.com", NOW - 90 * DAY);
    const fresh = store.addSite("app.example.com", NOW - 20 * DAY);
    store.applyBatch({
      hits: [
        hit(NOW - DAY),
        hit(NOW - 40 * DAY),
        ...Array.from({ length: 5 }, () => hit(NOW - DAY, { siteId: other.id })),
        ...Array.from({ length: 4 }, () => hit(NOW - DAY, { siteId: fresh.id })),
      ],
    });
    const range = { length: "30d", back: 0 } as const;
    const { body } = await get(sourceHref(null, "referrer", "Google", range));
    expect(body).toContain('<span class="tt">Google</span><span class="under">All sites</span>');
    expect(body).toContain('data-part="figure" aria-label="10"');
    // R513: the sites with a change, then the one that was not counted before.
    expect(body).toMatch(
      /<b class="up">5 more<\/b> than .*and 4 from app.example.com, new on 28 Nov</,
    );
    expect([...rowLinks(body)]).toEqual(
      ["docs.example.com", "app.example.com", "example.com"].map((host) => [
        host,
        sourceHref(host, "referrer", "Google", range),
      ]),
    );
    const sites = body.slice(body.indexOf('data-part="sites"'), body.indexOf('data-part="pages"'));
    expect(sites).toContain(">Sites visited</h2>");
    expect([...sites.matchAll(/<span class="(?:change|part)">([^<]*)</g)].map((m) => m[1])).toEqual(
      ["5 more", "50%", "new", "40%", "the same", "10%"],
    );
    expect(body).toContain(">Pages visited</h2>");
    expect(body).toContain('data-back href="/sources" aria-label="Back"');
  });

  test("R417, R541d: no visits in the range show 0 and say so in place of the pages", async () => {
    store.applyBatch({ hits: [hit(NOW - 60 * DAY)] });
    const { status, body } = await get(
      sourceHref("example.com", "referrer", "Google", { length: "7d" }),
    );
    expect(status).toBe(200);
    expect(body).toContain('data-part="figure" aria-label="0"');
    expect(body).toContain('<p class="empty-list">No visits in these days</p>');
    expect(main(body)).not.toMatch(/class="cards|Pages visited/);
  });

  test("R414: visits that all came before pages were counted by source are a figure without a list", async () => {
    serve(Date.UTC(2026, 11, 13, 10, 20));
    store.applyBatch({ hits: [hit(NOW - 20 * DAY)] });
    const of = async () => (await get(sourceHref("example.com", "referrer", "Google"))).body;
    expect(await of()).toContain('data-part="figure" aria-label="1"');
    expect(main(await of())).not.toMatch(/Pages visited|No visits|Since/);
    store.applyBatch({ hits: [hit(NOW - DAY)] });
    expect(await of()).toContain('data-part="figure" aria-label="2"');
    expect(await of()).toContain(">Pages visited</h2>");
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
    const site = rowLinks((await get(sourcesHref("example.com", range))).body);
    expect(Object.fromEntries(site)).toEqual({
      Google: "/sites/example.com/referrer?name=Google&r=7d",
      "Typed or unknown": "/sites/example.com/referrer?name=Direct&r=7d",
      "example.org": null,
      Other: null,
      launch: "/sites/example.com/campaign?name=launch&r=7d",
      Portugal: "/sites/example.com/country?name=PT&r=7d",
    });
    const page = rowLinks((await get(pageHref("example.com", "/docs", range))).body);
    expect(Object.fromEntries(page)).toEqual({
      Google: "/sites/example.com/referrer?name=Google&page=%2Fdocs&r=7d",
      "Typed or unknown": "/sites/example.com/referrer?name=Direct&page=%2Fdocs&r=7d",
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
      expect(body).toContain(`<span class="tt">${name}</span>`);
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
    const links = rowLinks((await get(sourcesHref("example.com"))).body);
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

  test("R512: its pages are not new only because sources are counted per page since a later day", async () => {
    serve(NOW - 5 * DAY);
    store.applyBatch({ hits: [40, 20, 3].map((ago) => hit(NOW - ago * DAY, { page: "/old" })) });
    for (const path of [
      "/sites/example.com/referrer?name=Google",
      "/sources/referrer?name=Google",
    ]) {
      const { body } = await get(path);
      expect(body).toContain('data-part="pages"');
      expect(body).not.toContain("<small>new</small>");
    }
  });

  test("R512: over all sites a new site says so beside an older one, and not alone", async () => {
    const young = store.addSite("young.example.com", NOW - 9 * DAY);
    const at = NOW - 3 * DAY;
    // The older site had its visits from somewhere else.
    store.applyBatch({
      hits: [hit(at, { siteId: young.id, page: "/young" }), hit(at, { referrer: "Bing" })],
    });
    const path = "/sources/referrer?name=Google";
    expect((await get(path)).body).not.toMatch(/>new</);
    store.applyBatch({ hits: [hit(at), hit(NOW - 33 * DAY)] });
    const { body } = await get(path);
    expect(body.match(/>new</g)).toHaveLength(2);
    expect(body).toContain("<small>new</small>");
  });
});
