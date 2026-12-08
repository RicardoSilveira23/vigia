import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { DAY_MS } from "../collection/window";
import { CSS } from "./assets";
import {
  countryName,
  NO_DATA_NOTE,
  NO_REFERRERS_NOTE,
  NOT_LISTED,
  referrerHost,
  UNAVAILABLE_NOTE,
} from "./breakdowns";
import { escapeHtml } from "./escape";
import { type BreakdownSeed, seedBreakdown, seedTraffic } from "./seed";
import { formatNumber } from "./series";
import { type Fixture, fixture, getTabs, pageListRows, refusedReason } from "./test-support";

// The fake clock starts at 2024-01-15T12:00:00Z. The default range (30 days) is the days
// 2023-12-17 up to 2024-01-15; the days due are those before 2024-01-14, so 28 whole days.
const FROM = new Date("2023-12-17T00:00:00Z");
const TO = new Date("2024-01-14T00:00:00Z");
const DAYS = (TO.getTime() - FROM.getTime()) / DAY_MS;
const SITE = "example.com";
// Only the days of the range are seeded in these tests, so the preceding range holds none.
const NO_EARLIER = "no earlier data";
const SCRIPTY = `<script>alert(1)</script>"'`;

let fx: Fixture;
beforeEach(() => {
  fx = fixture();
});
afterEach(() => fx.close());

function seed(
  breakdown: string,
  values: BreakdownSeed["values"],
  extra: Partial<BreakdownSeed> = {},
) {
  seedBreakdown(fx.store, { site: SITE, breakdown, from: FROM, to: TO, values, ...extra });
}

async function get(path = `/site/${SITE}`) {
  return getTabs(fx.handler(), path, ["traffic", "pages", "visitors"]);
}

/** The text of a page: its tags removed. */
function textOf(markup: string): string {
  return markup.replace(/<[^>]*>/g, "");
}

/** A list card of the Traffic tab (R162): its share rows, the hidden rest included, are [name, figure, share]. */
function card(markup: string, id: string): string {
  return (
    new RegExp(`<section id="${id}" class="card[^"]*">[\\s\\S]*?</section>`).exec(markup)?.[0] ?? ""
  );
}

function shareRows(markup: string): string[][] {
  return [...markup.matchAll(/<div class="share-row(?: share-rest)?">(.*?)<\/div>/g)].map((m) =>
    // The figure is a cell with its number (and marks) inside (R256).
    [
      ...(m[1] ?? "").matchAll(
        /<span class="(?:trunc|c-views|c-share)">(.*?)<\/span>(?=<span class="c-|<\/span>|$)/g,
      ),
    ].map((c) => (c[1] ?? "").replace(/<[^>]*>/g, "")),
  );
}

function section(markup: string, id: string): string {
  return new RegExp(`<section id="${id}">[\\s\\S]*?</section>`).exec(markup)?.[0] ?? "";
}

/** The path, page views, share and change of each row of the Pages list. */
function pageRows(markup: string): string[][] {
  return pageListRows(markup).map((r) => [r.path, r.views, r.share, r.change]);
}

function total(perDay: number): string {
  return formatNumber(perDay * DAYS);
}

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

describe("Pages, referrers and countries", () => {
  test("R32: the Pages list shows each path's page views from the list that ranks it, most first", async () => {
    seed("path", [
      { value: "/a", perDay: 10 },
      { value: "/b", perDay: 30 },
    ]);
    seed("browser_path", [
      { value: "/b", perDay: 5 },
      { value: "/a", perDay: 2 },
    ]);
    const { response, body } = await get();
    expect(response.status).toBe(200);
    // The browser list ranks; its figures are the page views, and the share is of their total.
    expect(pageRows(body)).toEqual([
      ["/b", total(5), "71.4%", NO_EARLIER],
      ["/a", total(2), "28.6%", NO_EARLIER],
    ]);
  });

  test("R165: every page is listed, the stored other row is no row, and the total and the shares count it", async () => {
    const values = Array.from({ length: 55 }, (_, i) => ({
      value: `/p${String(i).padStart(2, "0")}`,
      perDay: 100 - i,
    }));
    seed("path", values, { otherPerDay: 7 });
    const { body } = await get();
    const list = pageListRows(body);
    expect(list).toHaveLength(55);
    expect(list.map((r) => r.rank)).toEqual(values.map((_, i) => String(i + 1)));
    expect(list[0]).toMatchObject({ path: "/p00", views: total(100), share: "2.5%" });
    expect(list[54]).toMatchObject({ path: "/p54", views: total(46) });
    // 55 pages hold 4,015 a day and the stored "other" row 7: the total says both.
    expect(textOf(section(body, "pages"))).toContain(`55 pages ${total(4022)} page views`);
    expect(body).not.toContain(">other<");
  });

  test("R32: a site without browser-measured data shows the lists without those columns", async () => {
    seed("path", [{ value: "/a", perDay: 10 }]);
    seed("country", [{ value: "Portugal", perDay: 4 }]);
    const { body } = await get();
    expect(pageRows(body)).toEqual([["/a", total(10), "100.0%", NO_EARLIER]]);
    expect(shareRows(card(body, "countries"))).toEqual([["Portugal", total(4), "100%"]]);
    expect(body).not.toContain("Page views counted in readers&#39; browsers");
  });

  test("R33: referrer hosts come from browser analytics, with internal and direct named", async () => {
    seed(
      "browser_referrer",
      [
        { value: "news.example.org", perDay: 3 },
        { value: SITE, perDay: 8 },
        { value: "(none)", perDay: 20 },
      ],
      { otherPerDay: 1 },
    );
    const { body } = await get();
    const referrers = card(body, "referrers");
    // R162: the card's rows hold the hosts with their shares of the list, other last.
    expect(shareRows(referrers)).toEqual([
      ["direct", total(20), "63%"],
      ["internal", total(8), "25%"],
      ["news.example.org", total(3), "9%"],
      ["other", total(1), "3%"],
    ]);
    expect(referrers).not.toContain("(none)");
    expect(referrers).not.toContain(escapeHtml(NO_REFERRERS_NOTE));
  });

  test("R33: a site without browser analytics says that the edge data holds no referrers", async () => {
    seed("path", [{ value: "/a", perDay: 10 }]);
    const { response, body } = await get();
    expect(response.status).toBe(200);
    const referrers = card(body, "referrers");
    expect(referrers).toContain(escapeHtml(NO_REFERRERS_NOTE));
    expect(referrers).not.toContain("<table>");
  });

  test("R33: a site with referrers stored outside the range gets no-data, not the edge note", async () => {
    seed("browser_referrer", [{ value: "news.example.org", perDay: 3 }], {
      from: new Date("2020-01-01T00:00:00Z"),
      to: new Date("2020-01-10T00:00:00Z"),
    });
    const { body } = await get();
    const referrers = card(body, "referrers");
    expect(referrers).toContain(NO_DATA_NOTE);
    expect(referrers).not.toContain(escapeHtml(NO_REFERRERS_NOTE));
  });

  test("R34: countries list requests and browser page views, other last", async () => {
    seed(
      "country",
      [
        { value: "Portugal", perDay: 40 },
        { value: "Spain", perDay: 9 },
      ],
      { otherPerDay: 2 },
    );
    seed("browser_country", [
      { value: "Portugal", perDay: 6 },
      { value: "Spain", perDay: 1 },
    ]);
    const { body } = await get();
    // R162: countries count page views in readers' browsers, as the Visitors tab did.
    const list = shareRows(card(body, "countries"));
    expect(list.map((r) => r.slice(0, 2))).toEqual([
      ["Portugal", total(6)],
      ["Spain", total(1)],
      ["other", "0"],
    ]);
    expect(list[0]).toEqual(["Portugal", total(6), "86%"]);
  });

  test("R34: a value the browser source does not list is not shown as zero", async () => {
    seed("country", [
      { value: "Portugal", perDay: 40 },
      { value: "Spain", perDay: 9 },
    ]);
    seed("browser_country", [{ value: "Portugal", perDay: 6 }]);
    const { body } = await get();
    expect(shareRows(card(body, "countries")).map((r) => r.slice(0, 2))).toEqual([
      ["Portugal", total(6)],
      ["Spain", NOT_LISTED],
    ]);
  });

  test("R42: a view recorded as unavailable says so and the rest of the page renders", async () => {
    seed("path", [{ value: "/a", perDay: 10 }]);
    fx.run({ dataset: "browser_referrers", reason: `${SITE}: unavailable (no plan)` });
    fx.run({
      dataset: "browser_countries",
      reason: `other.example.com: x; ${SITE}: unavailable (no plan)`,
    });
    const { response, body } = await get();
    expect(response.status).toBe(200);
    expect(card(body, "referrers")).toContain(UNAVAILABLE_NOTE);
    expect(card(body, "countries")).toContain(UNAVAILABLE_NOTE);
    expect(section(body, "pages")).not.toContain(UNAVAILABLE_NOTE);
    expect(pageRows(body)).toEqual([["/a", total(10), "100.0%", NO_EARLIER]]);
    expect(section(body, "traffic")).toContain("<table>");
  });

  test("R42: a site that the run log does not name is not shown as unavailable", async () => {
    fx.run({ dataset: "browser_referrers", reason: "blog.example.com: unavailable (no plan)" });
    const { body } = await get();
    expect(card(body, "referrers")).not.toContain(UNAVAILABLE_NOTE);
  });

  test("R42: a plan refusal logged as a failed run shows the note on pages, referrers and countries", async () => {
    for (const dataset of ["browser_paths", "browser_referrers", "daily_countries"]) {
      fx.run({
        dataset,
        outcome: "failed",
        reason: "rumPageloadEventsAdaptiveGroups cannot be queried: disabled",
      });
    }
    const { response, body } = await get();
    expect(response.status).toBe(200);
    for (const part of [section(body, "pages"), card(body, "referrers"), card(body, "countries")]) {
      expect(part).toContain(UNAVAILABLE_NOTE);
      expect(part).not.toContain(NO_DATA_NOTE);
    }
    expect(section(body, "traffic")).toContain("<table>");
  });

  test("R42: a later successful run clears a plan refusal, and other failures are not shown as one", async () => {
    fx.run({
      dataset: "browser_paths",
      outcome: "failed",
      reason: "x cannot be queried: field-unavailable (y)",
    });
    await fx.clock.sleep(1000);
    fx.run({ dataset: "browser_paths" });
    fx.run({
      dataset: "browser_referrers",
      outcome: "failed",
      reason: "x cannot be queried: too-old",
    });
    const { body } = await get();
    expect(section(body, "pages")).not.toContain(UNAVAILABLE_NOTE);
    expect(card(body, "referrers")).not.toContain(UNAVAILABLE_NOTE);
  });

  test("R165: an empty browser result lists no page, as no page has page views in the ranking list", async () => {
    seed("path", [
      { value: "/a", perDay: 10 },
      { value: "/b", perDay: 30 },
    ]);
    seed("browser_path", []);
    const { body } = await get();
    expect(pageListRows(body)).toEqual([]);
    expect(section(body, "pages")).toContain(NO_DATA_NOTE);
  });

  test("R165: a partial browser result lists only the pages it holds; a page only the edge list holds is not a row", async () => {
    seed("path", [
      { value: "/a", perDay: 10 },
      { value: "/b", perDay: 30 },
      { value: "/c", perDay: 20 },
    ]);
    seed("browser_path", [{ value: "/a", perDay: 2 }]);
    const { body } = await get();
    const list = pageListRows(body);
    expect(list.map((r) => r.path)).toEqual(["/a"]);
    expect(list[0]).toMatchObject({ views: total(2), share: "100.0%" });
    expect(textOf(section(body, "pages"))).toContain("1 page ");
  });

  test("R41: sampled rows mark their figures as estimates and the page says so", async () => {
    seed("path", [{ value: "/a", perDay: 10 }], { sampled: true });
    const { body } = await get();
    expect(pageRows(body)).toEqual([["/a", `~${total(10)} (estimate)`, "~100.0%", NO_EARLIER]]);
    expect(body).toContain("Estimates are marked");
  });

  test("R39: days that are not complete are left out of the sums and the page says it is partial", async () => {
    seed("path", [{ value: "/a", perDay: 10 }], { incompleteDays: ["2024-01-12"] });
    const { body } = await get();
    const pages = section(body, "pages");
    expect(pageRows(body)).toEqual([
      ["/a", `${formatNumber(10 * (DAYS - 1))} (incomplete)`, "100.0%", NO_EARLIER],
    ]);
    expect(pages).toContain(`covers ${DAYS - 1} of ${DAYS} whole days`);
  });

  test("R42: an edge list whose latest run failed with a limits refusal says the plan lacks it", async () => {
    const now = fx.clock.now();
    fx.run({ dataset: "daily_paths", outcome: "failed", reason: refusedReason("disabled", now) });
    fx.run({
      dataset: "daily_countries",
      outcome: "failed",
      reason: refusedReason("field-unavailable", now),
    });
    const { response, body } = await get();
    expect(response.status).toBe(200);
    expect(section(body, "pages")).toContain(UNAVAILABLE_NOTE);
    expect(card(body, "countries")).toContain(UNAVAILABLE_NOTE);
    expect(card(body, "referrers")).not.toContain(UNAVAILABLE_NOTE);
  });

  test("R97 (amended by R165): a 24h range says that no whole day is due yet and a 7d range names the complete days covered in the Pages head", async () => {
    const day = await get(`/site/${SITE}?range=24h`);
    expect(day.body).toContain("No whole UTC day of this range has ended yet");
    expect(textOf(day.body)).not.toContain("lists cover complete days");
    seed("path", [{ value: "/a", perDay: 10 }], { from: new Date("2024-01-01T00:00:00Z") });
    const week = await get(`/site/${SITE}?range=7d`);
    expect(textOf(week.body)).toContain("8 Jan to 13 Jan 2024 · lists cover complete days");
  });

  test("R39: a missing day before yesterday is not hidden by a complete yesterday", async () => {
    seed("path", [{ value: "/a", perDay: 10 }], {
      from: new Date("2024-01-08T00:00:00Z"),
      to: new Date("2024-01-15T00:00:00Z"),
      incompleteDays: ["2024-01-10"],
    });
    const { body } = await get(`/site/${SITE}?range=7d`);
    const pages = section(body, "pages");
    expect(pageRows(body)[0]).toEqual(["/a", "50 (incomplete)", "100.0%", NO_EARLIER]);
    expect(pages).toContain("covers 5 of 6 whole days");
  });

  test("R32: browser data for only the last week of a long range does not rank the list", async () => {
    seed(
      "path",
      [
        { value: "/e", perDay: 10 },
        { value: "/f", perDay: 5 },
      ],
      { from: new Date("2023-01-16T00:00:00Z") },
    );
    seed(
      "browser_path",
      [
        { value: "/f", perDay: 100 },
        { value: "/e", perDay: 1 },
      ],
      { from: new Date("2024-01-06T00:00:00Z") },
    );
    const { body } = await get(`/site/${SITE}?range=12m`);
    expect(pageListRows(body).map((r) => r.path)).toEqual(["/e", "/f"]);
  });

  test("R34: an edge country the visitor was not known for joins the browser's, shown as unknown", async () => {
    seed("country", [
      { value: "", perDay: 5 },
      { value: "Portugal", perDay: 1 },
    ]);
    seed("browser_country", [{ value: "(none)", perDay: 2 }]);
    const { body } = await get();
    expect(shareRows(card(body, "countries")).map((r) => r.slice(0, 2))).toEqual([
      ["unknown", total(2)],
      ["Portugal", NOT_LISTED],
    ]);
  });

  test("R32: a range that holds no stored day says no data, not zero", async () => {
    seed("path", [{ value: "/a", perDay: 10 }]);
    const { body } = await get(`/site/${SITE}?range=custom&from=2020-01-01&to=2020-01-10`);
    expect(section(body, "pages")).toContain("No data is stored for this range.");
    expect(section(body, "pages")).not.toContain("<table>");
  });

  test("R52: markup in a path, a referrer host and a country is shown as text", async () => {
    seed("path", [{ value: SCRIPTY, perDay: 10 }]);
    seed("browser_referrer", [{ value: SCRIPTY, perDay: 10 }]);
    seed("country", [{ value: SCRIPTY, perDay: 10 }]);
    const { body } = await get();
    const shown = escapeHtml(SCRIPTY);
    expect(section(body, "pages")).toContain(`<span class="c-path trunc">${shown}</span>`);
    for (const id of ["referrers", "countries"]) {
      expect(card(body, id)).toContain(`<span class="trunc">${shown}</span>`);
    }
    expect(body).not.toContain(SCRIPTY);
    expect(scriptElements(body)).toBe(0);
    // Parsed: the stored string opened no element.
    const count = async (selector: string): Promise<number> => {
      let n = 0;
      await new HTMLRewriter()
        .on(selector, {
          element() {
            n++;
          },
        })
        .transform(new Response(body))
        .text();
      return n;
    };
    // A path of the Pages list is text in its cell: it opened no element there either.
    expect(await count("#pages .c-path *")).toBe(0);
    // R162: a card's row names hold text only.
    expect(await count("#referrers .share-name .trunc *")).toBe(0);
    expect(await count("#countries .share-name .trunc *")).toBe(0);
  });
});

/** The bar width class and the share text of each share row of a list card (R108). */
function barRows(markup: string): { label: string; bar: string | null; share: string }[] {
  return [...markup.matchAll(/<div class="share-row(?: share-rest)?">(.*?)<\/div>/g)].map((m) => ({
    label: /<span class="trunc">(.*?)<\/span>/.exec(m[1] ?? "")?.[1] ?? "",
    bar: /<i class="(pw\d+)">/.exec(m[1] ?? "")?.[1] ?? null,
    share: /<span class="c-share">(.*?)<\/span>/.exec(m[1] ?? "")?.[1] ?? "",
  }));
}

describe("ranked lists", () => {
  test("R107: a list card shows six rows and the rest behind a Show more row naming their count", async () => {
    const hosts = Array.from({ length: 12 }, (_, i) => ({
      value: `https://h${String(i).padStart(2, "0")}.example.org/`,
      perDay: 100 - i,
    }));
    seed("browser_referrer", hosts, { otherPerDay: 3 });
    const { body } = await get();
    const referrers = card(body, "referrers");
    const rest = (markup: string) => [...markup.matchAll(/class="share-row share-rest"/g)].length;
    // Twelve hosts and "other" make thirteen rows: six shown, seven in the rest, other last.
    expect(shareRows(referrers)).toHaveLength(13);
    expect(rest(referrers)).toBe(7);
    expect(shareRows(referrers).at(-1)?.[0]).toBe("other");
    expect(referrers).toContain('<span class="when-closed">Show 7 more</span>');
    expect(referrers).toContain('<span class="when-open">Show fewer</span>');
    expect(referrers).toContain('<label class="more-row" for="more-referrers">');
    expect(referrers).not.toMatch(/<table|<details/);
    expect(scriptElements(body)).toBe(0);
    // A list of six rows or fewer has no Show more row and no rest.
    fx.close();
    fx = fixture();
    seed("browser_referrer", hosts.slice(0, 6));
    const small = card((await get()).body, "referrers");
    expect(shareRows(small)).toHaveLength(6);
    expect(small).not.toContain("more-toggle");
    expect(small).not.toContain("share-rest");
    expect(small).not.toContain("more-row");
    fx.close();
    fx = fixture();
    seed("browser_referrer", hosts.slice(0, 7));
    expect(card((await get()).body, "referrers")).toContain("Show 1 more<");
  });

  test("R107: the Pages list shows ten rows and the rest behind a control naming their count", async () => {
    const values = Array.from({ length: 50 }, (_, i) => ({
      value: `/p${String(i).padStart(2, "0")}`,
      perDay: 100 - i,
    }));
    seed("path", values, { otherPerDay: 3 });
    seed("browser_path", values);
    const { body } = await get();
    const pages = section(body, "pages");
    const [shown = "", rest = ""] = pages.split('<ol class="page-rows page-rest">');
    expect(rest).not.toBe("");
    expect(pageListRows(`${shown}</section>`)).toHaveLength(10);
    expect(pageListRows(`<section id="pages">${rest}`)).toHaveLength(40);
    // The control names the count and opens the rest without script; it also says how to close it.
    expect(rest).toContain(
      '<label class="more-row" for="more-pages"><span class="when-closed">Show 40 more pages</span><span class="when-open">Show fewer</span><svg class="chev" viewBox="0 0 10 10" width="10" height="10" aria-hidden="true" focusable="false"><path d="M2 3.5l3 3 3-3"/></svg></label>',
    );
    expect(pages).toContain('<div class="card pages rows-end" data-pages>');
    expect(pages).not.toMatch(/tablebox|scroll|<table/);
    expect(scriptElements(body)).toBe(0);
    // A list of ten rows has no disclosure, and a list of eleven names its one page.
    fx.close();
    fx = fixture();
    seed("path", values.slice(0, 10));
    seed("browser_path", values.slice(0, 10));
    const small = section((await get()).body, "pages");
    expect(small).not.toContain("more-toggle");
    expect(pageListRows(small)).toHaveLength(10);
    fx.close();
    fx = fixture();
    seed("path", values.slice(0, 11));
    seed("browser_path", values.slice(0, 11));
    expect(section((await get()).body, "pages")).toContain("Show 1 more page<");
  });

  test("R108: a row carries a bar as its share of the largest and its share of the total as text", async () => {
    const values = [
      { value: "https://a.example.org/", perDay: 30 },
      { value: "https://b.example.org/", perDay: 15 },
      { value: "https://c.example.org/", perDay: 5 },
    ];
    seed("browser_referrer", values, { otherPerDay: 5 });
    const { body } = await get();
    const list = barRows(card(body, "referrers"));
    // The total is 55 a day including "other": 30, 15, 5 and 5 of it. The bar width is the
    // share of the largest, rounded to 5 points.
    expect(list).toEqual([
      { label: "a.example.org", bar: "pw100", share: "55%" },
      { label: "b.example.org", bar: "pw50", share: "27%" },
      { label: "c.example.org", bar: "pw15", share: "9%" },
      { label: "other", bar: null, share: "9%" },
    ]);
  });

  test("R109: a country shows by its English name, an unknown code as itself", async () => {
    seed("country", [
      { value: "PT", perDay: 9 },
      { value: "QQ", perDay: 8 },
      { value: "(none)", perDay: 7 },
      { value: "Portugal", perDay: 6 },
    ]);
    const { body } = await get();
    expect(shareRows(card(body, "countries")).map((r) => r[0])).toEqual([
      "Portugal",
      "QQ",
      "unknown",
      "Portugal",
    ]);
    expect(countryName("gb")).toBe("United Kingdom");
    expect(countryName("T1")).toBe("T1");
  });

  test("R110: a referrer shows as a host", async () => {
    seed("browser_referrer", [
      { value: "https://news.example.org/a/b?x=1#top", perDay: 9 },
      { value: "search.example.net/results", perDay: 8 },
      { value: "https://user:secret@host.example.org:8080/p", perDay: 7 },
      { value: "https://EXAMPLE.com/page", perDay: 6 },
      { value: "(none)", perDay: 5 },
      { value: "not a host !", perDay: 4 },
    ]);
    const { body } = await get();
    const labels = shareRows(card(body, "referrers")).map((r) => r[0]);
    expect(labels).toEqual([
      "news.example.org",
      "search.example.net",
      "host.example.org",
      "internal",
      "direct",
      "not a host !",
    ]);
    expect(body).not.toContain("secret");
    // A value that is no address does not throw and is shown as stored.
    for (const junk of ["", "http://", "://x", "[", "https://[::", "\u0000"]) {
      expect(() => referrerHost(junk)).not.toThrow();
    }
    expect(referrerHost("http://")).toBe("http://");
    // A space after the host is junk too, not a host named after the scheme.
    expect(referrerHost("https://a b/")).toBe("https://a b/");
  });

  test("R111: list heads and figures do not break inside a word or number", async () => {
    // R165: the Pages tab is no longer a table; the user-agent list and the chart figures tables still stack.
    const phone = CSS.slice(CSS.indexOf("@media (max-width: 699px)"));
    // The caption of a block table would shrink to one letter a line; a hidden row stays hidden.
    // The rules stack a chart's figures table with more than two figure columns; none swipes sideways.
    const wide = ".tablebox table:has(td:nth-child(4))";
    expect(phone).toContain(`${wide} tr[hidden] { display: none; }`);
    expect(phone).toContain(`${wide} caption { display: block; }`);
    expect(phone).toContain(`${wide} tr { display: grid;`);
    expect(phone).toContain(`${wide} td::before { content: attr(data-label);`);
    expect(CSS).not.toMatch(/\.tablebox\s*\{[^}]*overflow/);
    expect(CSS).not.toContain("swiped sideways");
    // Words are kept whole in heads and figures; a share row's name stays on one line and is cut with an ellipsis.
    expect(CSS).toContain("th, td { overflow-wrap: normal; word-break: keep-all; }");
    expect(CSS).not.toMatch(/(?:^|\n)(?:th|td)[^{]*\{[^}]*(?:anywhere|break-all|hyphens: auto)/);
    expect(CSS).toMatch(/\n\.trunc \{[^}]*text-overflow: ellipsis; white-space: nowrap;/);
    expect(CSS).not.toMatch(
      /\.(?:share-row|share-name|c-views|c-share)[^{]*\{[^}]*(?:anywhere|break-all)/,
    );
  });
});

test("R32: the breakdown seed and the traffic seed can share one store", () => {
  const f = fixture();
  try {
    seedTraffic(f.store, { sites: [SITE], from: FROM, to: TO });
    seedBreakdown(f.store, {
      site: SITE,
      breakdown: "path",
      from: FROM,
      to: TO,
      values: [{ value: "/a", perDay: 1 }],
    });
    const result = f.reading.breakdown(SITE, "2023-12-17", "2024-01-14", {
      edge: "path",
      browser: "browser_path",
      rank: "edge",
      limit: 50,
    });
    expect(result.rows).toEqual([{ value: "/a", edge: DAYS, browser: null }]);
  } finally {
    f.close();
  }
});
