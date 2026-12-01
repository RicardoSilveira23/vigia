import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { DAY_MS } from "../collection/window";
import { CSS } from "./assets";
import {
  countryName,
  NO_DATA_NOTE,
  NO_REFERRERS_NOTE,
  NOT_LISTED,
  referrerHost,
  TOP_LIMIT,
  UNAVAILABLE_NOTE,
} from "./breakdowns";
import { escapeHtml } from "./escape";
import { type BreakdownSeed, seedBreakdown, seedTraffic } from "./seed";
import { formatNumber } from "./series";
import { type Fixture, fixture, getTabs, refusedReason } from "./test-support";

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

/** A list card of the Traffic tab (R162): its share rows are [name, figure, share]. */
function card(markup: string, id: string): string {
  return (
    new RegExp(`<section id="${id}" class="card[^"]*">[\\s\\S]*?</section>`).exec(markup)?.[0] ?? ""
  );
}

function shareRows(markup: string): string[][] {
  return [...markup.matchAll(/<div class="share-row">(.*?)<\/div>/g)].map((m) =>
    [...(m[1] ?? "").matchAll(/<span class="(?:trunc|c-views|c-share)">(.*?)<\/span>/g)].map(
      (c) => c[1] ?? "",
    ),
  );
}

function section(markup: string, id: string): string {
  return new RegExp(`<section id="${id}">[\\s\\S]*?</section>`).exec(markup)?.[0] ?? "";
}

/**
 * The rows of the lists of a section. A list that opens to more rows repeats its heads (R107) and
 * every row ends in its share and holds a bar (R108): both are left out here and have their own tests.
 */
function rows(markup: string): string[][] {
  const all = [...markup.matchAll(/<tr>(.*?)<\/tr>/g)].map((m) =>
    // A path is a link to its view (R32): the cell's text is what the row says.
    [...(m[1] ?? "").replace(/<svg.*?<\/svg>/g, "").matchAll(/<t[hd][^>]*>(.*?)<\/t[hd]>/g)].map(
      (c) =>
        (c[1] ?? "")
          .replace(/^<a [^>]*>(.*)<\/a>$/, "$1")
          .replace(/^<span class="chg [^"]*">(.*)<\/span>$/, "$1"),
    ),
  );
  const head = all[0]?.join("|");
  return all.filter((r, i) => i === 0 || r.join("|") !== head).map((r) => r.slice(0, -1));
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
  test("R32: pages list edge page views and browser page views per path, summed over the days, most first", async () => {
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
    expect(rows(section(body, "pages"))).toEqual([
      [
        "Path",
        "Page views counted by Cloudflare",
        "Page views counted in readers&#39; browsers",
        "Change",
      ],
      ["/b", total(30), total(5), NO_EARLIER],
      ["/a", total(10), total(2), NO_EARLIER],
    ]);
  });

  test("R32: the top 50 come first and the rest, with the stored other row, is one other row last", async () => {
    const values = Array.from({ length: 55 }, (_, i) => ({
      value: `/p${String(i).padStart(2, "0")}`,
      perDay: 100 - i,
    }));
    seed("path", values, { otherPerDay: 7 });
    const { body } = await get();
    expect(section(body, "pages")).toContain("up to 50</caption>");
    const table = rows(section(body, "pages")).slice(1);
    expect(table).toHaveLength(TOP_LIMIT + 1);
    expect(table[0]).toEqual(["/p00", total(100), NO_EARLIER]);
    expect(table[TOP_LIMIT - 1]).toEqual(["/p49", total(51), NO_EARLIER]);
    const beyond = values.slice(TOP_LIMIT).reduce((sum, v) => sum + v.perDay, 0) + 7;
    expect(table[TOP_LIMIT]).toEqual(["other", total(beyond), ""]);
    expect(body).not.toContain("/p50");
  });

  test("R32: a site without browser-measured data shows the lists without those columns", async () => {
    seed("path", [{ value: "/a", perDay: 10 }]);
    seed("country", [{ value: "Portugal", perDay: 4 }]);
    const { body } = await get();
    expect(rows(section(body, "pages"))[0]).toEqual([
      "Path",
      "Page views counted by Cloudflare",
      "Change",
    ]);
    expect(rows(card(body, "countries"))[0]).toEqual(["Country", "Requests"]);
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
    expect(rows(referrers)).toEqual([
      ["Referrer host", "Page views"],
      ["direct", total(20)],
      ["internal", total(8)],
      ["news.example.org", total(3)],
      ["other", total(1)],
    ]);
    // R162: the card's rows hold the three hosts with their shares of the list, other included.
    expect(shareRows(referrers)).toEqual([
      ["direct", total(20), "63%"],
      ["internal", total(8), "25%"],
      ["news.example.org", total(3), "9%"],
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
    expect(rows(card(body, "countries"))).toEqual([
      ["Country", "Page views"],
      ["Portugal", total(6)],
      ["Spain", total(1)],
      ["other", "0"],
    ]);
    expect(shareRows(card(body, "countries"))[0]).toEqual(["Portugal", total(6), "86%"]);
  });

  test("R34: a value the browser source does not list is not shown as zero", async () => {
    seed("country", [
      { value: "Portugal", perDay: 40 },
      { value: "Spain", perDay: 9 },
    ]);
    seed("browser_country", [{ value: "Portugal", perDay: 6 }]);
    const { body } = await get();
    expect(rows(card(body, "countries"))).toEqual([
      ["Country", "Page views"],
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
    expect(rows(section(body, "pages"))[1]).toEqual(["/a", total(10), NO_EARLIER]);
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

  test("R32: an empty browser result still lists the top edge paths", async () => {
    seed("path", [
      { value: "/a", perDay: 10 },
      { value: "/b", perDay: 30 },
    ]);
    seed("browser_path", []);
    const { body } = await get();
    expect(
      rows(section(body, "pages"))
        .slice(1)
        .map((r) => r[0]),
    ).toEqual(["/b", "/a"]);
  });

  test("R32: a partial browser result lists browser-ranked rows, then the top edge paths, without duplicates", async () => {
    seed("path", [
      { value: "/a", perDay: 10 },
      { value: "/b", perDay: 30 },
      { value: "/c", perDay: 20 },
    ]);
    seed("browser_path", [{ value: "/a", perDay: 2 }]);
    const { body } = await get();
    const table = rows(section(body, "pages")).slice(1);
    expect(table.map((r) => r[0])).toEqual(["/a", "/b", "/c"]);
    expect(table[0]).toEqual(["/a", total(10), total(2), NO_EARLIER]);
    expect(table[1]).toEqual(["/b", total(30), NOT_LISTED, NO_EARLIER]);
  });

  test("R41: sampled rows mark their figures as estimates and the page says so", async () => {
    seed("path", [{ value: "/a", perDay: 10 }], { sampled: true });
    const { body } = await get();
    expect(rows(section(body, "pages"))[1]).toEqual(["/a", `~${total(10)} (estimate)`, NO_EARLIER]);
    expect(body).toContain("Estimates are marked");
  });

  test("R39: days that are not complete are left out of the sums and the page says it is partial", async () => {
    seed("path", [{ value: "/a", perDay: 10 }], { incompleteDays: ["2024-01-12"] });
    const { body } = await get();
    const pages = section(body, "pages");
    expect(rows(pages)[1]).toEqual([
      "/a",
      `${formatNumber(10 * (DAYS - 1))} (partial)`,
      NO_EARLIER,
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

  test("R97: the lists say which complete days they cover", async () => {
    const { body } = await get();
    expect(textOf(body)).toContain("Lists cover complete days: 17 Dec 2023 to 13 Jan 2024");
  });

  test("R97: a 24h range says that no whole day is due yet and a 7d range names the complete days covered", async () => {
    const day = await get(`/site/${SITE}?range=24h`);
    expect(day.body).toContain("No whole UTC day of this range has ended yet");
    expect(day.body).not.toContain("Lists cover complete days");
    const week = await get(`/site/${SITE}?range=7d`);
    expect(textOf(week.body)).toContain("Lists cover complete days: 8 Jan to 13 Jan 2024");
  });

  test("R39: a missing day before yesterday is not hidden by a complete yesterday", async () => {
    seed("path", [{ value: "/a", perDay: 10 }], {
      from: new Date("2024-01-08T00:00:00Z"),
      to: new Date("2024-01-15T00:00:00Z"),
      incompleteDays: ["2024-01-10"],
    });
    const { body } = await get(`/site/${SITE}?range=7d`);
    const pages = section(body, "pages");
    expect(rows(pages)[1]).toEqual(["/a", "50 (partial)", NO_EARLIER]);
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
    const table = rows(section(body, "pages")).slice(1);
    expect(table.map((r) => r[0])).toEqual(["/e", "/f"]);
  });

  test("R34: an edge country the visitor was not known for joins the browser's, shown as unknown", async () => {
    seed("country", [
      { value: "", perDay: 5 },
      { value: "Portugal", perDay: 1 },
    ]);
    seed("browser_country", [{ value: "(none)", perDay: 2 }]);
    const { body } = await get();
    expect(rows(card(body, "countries"))).toEqual([
      ["Country", "Page views"],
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
    expect(section(body, "pages")).toContain(`<th scope="row">${shown}`);
    for (const id of ["referrers", "countries"]) {
      expect(card(body, id)).toContain(`<span class="trunc">${shown}</span>`);
      expect(card(body, id)).toContain(`<th scope="row">${shown}`);
    }
    expect(body).not.toContain(SCRIPTY);
    expect(scriptElements(body)).toBe(0);
    // Parsed: a row header holds text and its one bar only; the stored string opened no element.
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
    for (const id of ["#pages", "#referrers", "#countries"]) {
      const all = await count(`${id} th[scope=row] *`);
      const bars = await count(`${id} th[scope=row] svg.rank-bar`);
      const inner = await count(`${id} th[scope=row] svg.rank-bar *`);
      expect(all - bars - inner).toBe(0);
      expect(bars).toBeGreaterThanOrEqual(1);
    }
    // R162: a card's row names hold text only.
    expect(await count("#referrers .share-name .trunc *")).toBe(0);
    expect(await count("#countries .share-name .trunc *")).toBe(0);
  });
});

/** The rows of a list with the bar width of each: label, bar (null without one) and last cell. */
function barRows(markup: string): { label: string; bar: string | null; share: string }[] {
  return [...markup.matchAll(/<tr><th scope="row">(.*?)<\/th>(.*?)<\/tr>/g)].map((m) => ({
    label: (m[1] ?? "").replace(/<svg.*<\/svg>/, "").replace(/^<a [^>]*>(.*)<\/a>$/, "$1"),
    bar: /<rect width="([^"]*)"/.exec(m[1] ?? "")?.[1] ?? null,
    share: /<td[^>]*>([^<]*)<\/td>$/.exec(m[2] ?? "")?.[1] ?? "",
  }));
}

describe("ranked lists", () => {
  test("R107: a ranked list shows ten rows and the rest behind a disclosure naming their count", async () => {
    const values = Array.from({ length: 50 }, (_, i) => ({
      value: `/p${String(i).padStart(2, "0")}`,
      perDay: 100 - i,
    }));
    seed("path", values, { otherPerDay: 3 });
    seed("browser_path", values);
    const { body } = await get();
    const pages = section(body, "pages");
    const [shown = "", rest = ""] = pages.split(/<details>\n<summary>Show all 50<\/summary>/);
    expect(rest).not.toBe("");
    expect(barRows(shown)).toHaveLength(10);
    expect(barRows(rest)).toHaveLength(41);
    // The disclosure is a plain details element; "other" is the last row of it, and no box scrolls.
    expect(barRows(rest).at(-1)?.label).toBe("other");
    // Both tables keep a caption, so the second one has a name too.
    expect(rest).toContain(
      '<caption class="visually-hidden">Pages for example.com, up to 50, from row 11</caption>',
    );
    expect(pages).toContain('<div class="ranked" data-filter="Pages">');
    expect(pages).not.toMatch(/tablebox|scroll/);
    expect(CSS).not.toMatch(/max-height: 352px/);
    expect(scriptElements(body)).toBe(0);
    // A list of ten rows has no disclosure.
    fx.close();
    fx = fixture();
    seed("path", values.slice(0, 10));
    seed("browser_path", values.slice(0, 10));
    const small = section((await get()).body, "pages");
    expect(small).not.toContain("<details>\n<summary>Show all");
    expect(small).not.toContain("data-filter");
  });

  test("R108: a row carries a bar as its share of the largest and its share of the total as text", async () => {
    const values = [
      { value: "/a", perDay: 30 },
      { value: "/b", perDay: 15 },
      { value: "/c", perDay: 5 },
    ];
    seed("path", values);
    seed("browser_path", values, { otherPerDay: 5 });
    const { body } = await get();
    const list = barRows(section(body, "pages"));
    // The total is 55 a day including "other": 30, 15, 5 and 5 of it.
    expect(list).toEqual([
      { label: "/a", bar: "100", share: "54.5%" },
      { label: "/b", bar: "50", share: "27.3%" },
      { label: "/c", bar: "16.7", share: "9.1%" },
      { label: "other", bar: null, share: "9.1%" },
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
    const values = [{ value: "/a", perDay: 30 }];
    seed("path", values);
    seed("browser_path", values);
    const { body } = await get();
    const pages = section(body, "pages");
    // More than two figure columns: the extra figures stack under the label on a phone, each named.
    expect(pages).toContain('<table class="stack">');
    expect(pages).toMatch(/<td data-label="Page views counted by Cloudflare">/);
    expect(pages).toMatch(/<td data-label="Share">/);
    const phone = CSS.slice(CSS.indexOf("@media (max-width: 699px)"));
    expect(phone).toContain(".ranked .stack tr, ");
    expect(phone).toContain("content: attr(data-label)");
    // The caption of a block table would shrink to one letter a line; a filtered row stays hidden.
    expect(phone).toContain(".ranked .stack caption, ");
    expect(phone).toContain(".ranked .stack tr[hidden], ");
    // The same rules stack a chart's figures table with more than two figure columns; none swipes sideways.
    const wide = ".tablebox table:has(td:nth-child(4))";
    expect(phone).toContain(`${wide} tr[hidden] { display: none; }`);
    expect(phone).toContain(`${wide} caption { display: block; }`);
    expect(phone).toContain(`${wide} tr { display: grid;`);
    expect(phone).toContain(`${wide} td::before { content: attr(data-label);`);
    expect(CSS).not.toMatch(/\.tablebox\s*\{[^}]*overflow/);
    expect(CSS).not.toContain("swiped sideways");
    // Words are kept whole in heads and figures; only a label of a row may break anywhere.
    expect(CSS).toContain("th, td { overflow-wrap: normal; word-break: keep-all; }");
    expect(CSS).not.toMatch(/(?:^|\n)(?:th|td)[^{]*\{[^}]*(?:anywhere|break-all|hyphens: auto)/);
    expect(CSS).toContain('.ranked th[scope="row"] { overflow-wrap: anywhere;');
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
