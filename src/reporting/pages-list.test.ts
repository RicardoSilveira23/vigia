import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { SHOWN_PAGES } from "./pages-list";
import { parseQuery } from "./rules";
import { seedBreakdown, seedTraffic } from "./seed";
import { type Fixture, fixture, getTabs, pageListRows, request } from "./test-support";

// The fake clock starts at 2024-01-15T12:00:00Z. The default range (30 days) is 2023-12-17 up to
// 2024-01-15; 28 days are due, and the 28 before them start on 2023-11-17.
const SITE = "example.com";
const BEFORE = new Date("2023-11-17T00:00:00Z");
const START = new Date("2023-12-17T00:00:00Z");
const DUE = new Date("2024-01-14T00:00:00Z");
const DAYS = 28;

let fx: Fixture;
beforeEach(() => {
  fx = fixture();
});
afterEach(() => fx.close());

type Values = { value: string; perDay: number }[];

function seed(from: Date, to: Date, values: Values, breakdown = "path") {
  seedBreakdown(fx.store, { site: SITE, breakdown, from, to, values });
}

/** The pages of the two ranges: `now` per day in the range, `before` per day in the one before. */
function seedPages(pages: { path: string; now: number; before: number }[]) {
  seed(
    BEFORE,
    START,
    pages.filter((p) => p.before > 0).map((p) => ({ value: p.path, perDay: p.before })),
  );
  seed(
    START,
    DUE,
    pages.filter((p) => p.now > 0).map((p) => ({ value: p.path, perDay: p.now })),
  );
}

async function pages(query = ""): Promise<string> {
  const { body } = await getTabs(fx.handler(), `/site/${SITE}${query}`, ["pages"]);
  return body;
}

/** The Pages section of a served page. */
const list = (markup: string): string =>
  /<section id="pages">[\s\S]*?<\/section>/.exec(markup)?.[0] ?? "";

const paths = (markup: string) => pageListRows(markup).map((r) => r.path);

function scripts(markup: string): number {
  return markup.match(/<script/g)?.length ?? 0;
}

describe("the Pages list", () => {
  test("R278: every page has its trend, page views and change, and links to its path view; rank and share are not columns", async () => {
    seedPages([
      { path: "/a", now: 30, before: 10 },
      { path: "/b", now: 10, before: 20 },
      { path: "/c", now: 5, before: 5 },
    ]);
    const body = await pages();
    expect(pageListRows(body)).toEqual([
      { path: "/a", views: String(30 * DAYS), change: "↗ +200%", href: `/site/${SITE}?page=%2Fa` },
      { path: "/b", views: String(10 * DAYS), change: "↘ -50%", href: `/site/${SITE}?page=%2Fb` },
      { path: "/c", views: String(5 * DAYS), change: "→ 0%", href: `/site/${SITE}?page=%2Fc` },
    ]);
    // One trend of bars per row, named by its page, the last bar in the accent colour.
    expect(body.match(/<svg class="row-trend"/g)).toHaveLength(3);
    expect(body).toContain("<title>Page views per day for /a</title>");
    expect(body).toContain('<path class="last"');
    // The column heads are the four columns; the dates sit on the page's dates line, not in the head.
    const text = body.replace(/<[^>]*>/g, "");
    expect(text).toContain("Page30 daysViewsChange");
    expect(text).not.toContain("lists cover complete days");
    expect(body).not.toContain("c-rank");
    expect(body).not.toContain("c-share");
    // The path view of a row answers.
    expect(fx.handler()(request(`/site/${SITE}?page=%2Fa`)).status).toBe(200);
  });

  test("R278: the share of the site is the bar behind the name, as wide as the page's views are of the top page's, in steps of 5%", async () => {
    seedPages([
      { path: "/a", now: 40, before: 10 },
      { path: "/b", now: 20, before: 10 },
      { path: "/c", now: 3, before: 10 },
    ]);
    const body = await pages();
    const bars = [
      ...body.matchAll(
        /<span class="c-path share-name"><i class="(pw\d+)"><\/i><span class="trunc">([^<]*)</g,
      ),
    ];
    expect(bars.map((m) => [m[2], m[1]])).toEqual([
      ["/a", "pw100"],
      ["/b", "pw50"],
      ["/c", "pw10"],
    ]);
  });

  test("R277: the heading gives the listed pages, their page views, the last complete day and the site's own page views, and they equal the CSV", async () => {
    seedTraffic(fx.store, {
      sites: [SITE],
      from: new Date("2023-06-01T00:00:00Z"),
      to: new Date("2024-01-15T12:00:00Z"),
    });
    seedPages([
      { path: "/a", now: 30, before: 10 },
      { path: "/b", now: 10, before: 20 },
    ]);
    const text = (await pages()).replace(/<[^>]*>/g, "");
    const csv = await fx
      .handler()(request(`/site/${SITE}?tab=pages&format=csv`))
      .text();
    const [listed, views, day, site] =
      (csv.split("\r\n\r\n")[1] ?? "").split("\r\n")[2]?.split(",") ?? [];
    expect(listed).toBe("2");
    expect(views).toBe(String(40 * DAYS));
    expect(day).toBe("2024-01-13");
    expect(Number(site)).toBeGreaterThan(0);
    const own = Number(site).toLocaleString("en-US");
    expect(text).toContain(
      `2 pages ${(40 * DAYS).toLocaleString("en-US")} page views on listed pages`,
    );
    expect(text).toContain(
      `Complete days only, to 13 Jan 2024 · the site had ${own} page views in all`,
    );
    // The CSV keeps rank and share.
    const rows = (csv.split("\r\n\r\n")[0] ?? "").split("\r\n");
    expect(rows[1]).toContain("rank,path");
    expect(rows[1]?.endsWith("share_percent")).toBe(true);
    expect(rows[2]?.split(",")[0]).toBe("1");
    expect(rows[2]?.split(",").at(-1)).toBe("75");
  });

  test("R263: a row's change is coloured only when it differs from the site's by more than 5 points, and keeps its arrow and sign", async () => {
    seedTraffic(fx.store, {
      sites: [SITE],
      from: new Date("2023-06-01T00:00:00Z"),
      to: new Date("2024-01-15T12:00:00Z"),
    });
    seedPages([
      { path: "/big", now: 30, before: 10 },
      { path: "/drop", now: 5, before: 20 },
    ]);
    const body = await pages();
    const classes = [...body.matchAll(/<span class="chg (chg-[a-z]+)">([^<]*)</g)].map((m) => [
      m[2],
      m[1],
    ]);
    expect(classes).toEqual([
      ["↗ +200%", "chg-pos"],
      ["↘ -75%", "chg-neg"],
    ]);
  });

  test("R165: the trend of a page is on the page's own scale and the page's days are the ranking list's", async () => {
    const third = new Date("2023-12-20T00:00:00Z");
    seed(START, third, [{ value: "/a", perDay: 9 }]);
    seed(third, DUE, [{ value: "/a", perDay: 3 }]);
    const body = await pages();
    // 28 bars on 96 px: the usual day is 3 (R262), so the axis top is 4; the first three days (9) are cut at full height, the rest are 15 high.
    expect(body).toMatch(/<path class="bars" d="M0\.5 5h2\.43v15h-2\.43z/);
    expect(body).toContain("v5h-2.43z");
  });

  test("R287: the list sends its first ten rows and a link that asks for the rest, which come with more=1 and a link back", async () => {
    seedPages(
      Array.from({ length: 25 }, (_, i) => ({
        path: `/p${String(i).padStart(2, "0")}`,
        now: 100 - i,
        before: 50,
      })),
    );
    const body = await pages();
    expect(SHOWN_PAGES).toBe(10);
    expect(scripts(body)).toBe(1);
    expect(list(body)).not.toMatch(/<(?:input|button)[^>]* hidden|more-toggle/);
    expect(paths(body)).toEqual(Array.from({ length: 10 }, (_, i) => `/p0${i}`));
    // A link, so it works without script; the page it asks for keeps the range and the order.
    expect(list(body)).toContain(
      '<a class="more-row" href="/site/example.com?tab=pages&amp;more=1#pages">Show 15 more pages<svg class="chev" viewBox="0 0 10 10" width="10" height="10" aria-hidden="true" focusable="false"><path d="M2 3.5l3 3 3-3"/></svg></a>',
    );
    const more = await fx
      .handler()(request(`/site/${SITE}?tab=pages&more=1`))
      .text();
    expect(paths(more)).toHaveLength(25);
    expect(list(more)).toContain(
      '<a class="more-row open" href="/site/example.com?tab=pages#pages">Show fewer<svg class="chev" viewBox="0 0 10 10" width="10" height="10" aria-hidden="true" focusable="false"><path d="M2 3.5l3 3 3-3"/></svg></a>',
    );
    const changed = await fx
      .handler()(request(`/site/${SITE}?range=90d&tab=pages&order=changed`))
      .text();
    expect(list(changed)).toContain(
      'href="/site/example.com?range=90d&amp;tab=pages&amp;order=changed&amp;more=1#pages"',
    );
  });

  test("R287: at every range the list sends ten rows and names the rest", async () => {
    // "all" starts at the site's first stored hour.
    seedTraffic(fx.store, { sites: [SITE], from: BEFORE, to: new Date("2024-01-15T12:00:00Z") });
    seedPages(Array.from({ length: 25 }, (_, i) => ({ path: `/p${i}`, now: 100 - i, before: 50 })));
    for (const range of ["7d", "30d", "90d", "12m", "all"]) {
      const body = await fx
        .handler()(request(`/site/${SITE}?range=${range}&tab=pages`))
        .text();
      expect([range, paths(body).length]).toEqual([range, 10]);
      expect(list(body)).toContain(">Show 15 more pages<");
      const more = await fx
        .handler()(request(`/site/${SITE}?range=${range}&tab=pages&more=1`))
        .text();
      expect([range, paths(more).length]).toEqual([range, 25]);
    }
  });

  test("R165: ten pages or fewer have no control, and one page more says page, not pages", async () => {
    seedPages(Array.from({ length: 10 }, (_, i) => ({ path: `/p${i}`, now: 10 + i, before: 5 })));
    expect(list(await pages())).not.toContain("more-row");
    fx.close();
    fx = fixture();
    seedPages(Array.from({ length: 11 }, (_, i) => ({ path: `/p${i}`, now: 10 + i, before: 5 })));
    expect(list(await pages())).toContain("Show 1 more page<");
  });

  test("R287: the filter is a form the server answers with every page of the range that holds the text, past the first ten and in any case", async () => {
    seedPages(
      Array.from({ length: 25 }, (_, i) => ({
        path: `/p${String(i).padStart(2, "0")}`,
        now: 100 - i,
        before: 5,
      })),
    );
    const body = await pages("?order=changed");
    // The form works without script: GET to the site page, the tab and order as fields, the text named.
    const form = /<form class="field" role="search"[\s\S]*?<\/form>/.exec(list(body))?.[0] ?? "";
    expect(form).toContain('method="get" action="/site/example.com" data-filter>');
    expect(form).toContain('<input type="hidden" name="tab" value="pages">');
    expect(form).toContain('<input type="hidden" name="order" value="changed">');
    // The field takes no more than the server accepts, so a long paste is cut, not refused.
    expect(form).toContain(
      '<label class="visually-hidden" for="page-filter">Filter pages</label><input type="search" id="page-filter" name="filter" placeholder="Filter pages" autocomplete="off" maxlength="1024" value="">',
    );
    expect(body).toContain('<p class="no-match" role="status" hidden>No page matches</p>');
    const filtered = async (query: string) =>
      fx
        .handler()(request(`/site/${SITE}?tab=pages&${query}`))
        .text();
    // /p24 is the last row, past the ten sent without a filter.
    const last = await filtered("filter=P24");
    expect(paths(last)).toEqual(["/p24"]);
    expect(list(last)).toContain('value="P24">');
    expect(list(last)).not.toContain("more-row");
    // Every match is sent, even past ten, and no Show more row.
    const many = await filtered("filter=%2Fp1");
    expect(paths(many)).toEqual(Array.from({ length: 10 }, (_, i) => `/p1${i}`));
    const all = await filtered("filter=p");
    expect(paths(all)).toHaveLength(25);
    expect(list(all)).not.toContain("more-row");
    // No match: no row, and the line says so without script.
    const none = await filtered("filter=nothing+here");
    expect(paths(none)).toEqual([]);
    expect(none).toContain('<p class="no-match" role="status">No page matches</p>');
    // An empty or blank text is no filter.
    expect(paths(await filtered("filter=+"))).toHaveLength(10);
    // The order and range links keep the text.
    expect(list(last)).toContain(
      'href="/site/example.com?tab=pages&amp;order=changed&amp;filter=P24"',
    );
  });

  test("R287: on the whole list the filter form carries more=1, so clearing the text keeps the list open", async () => {
    seedPages(Array.from({ length: 25 }, (_, i) => ({ path: `/p${i}`, now: 100 - i, before: 5 })));
    const form = async (query: string) => {
      const body = await fx
        .handler()(request(`/site/${SITE}?tab=pages&${query}`))
        .text();
      return /<form class="field" role="search"[\s\S]*?<\/form>/.exec(list(body))?.[0] ?? "";
    };
    expect(await form("more=1")).toContain('<input type="hidden" name="more" value="1">');
    expect(await form("more=1&filter=p1")).toContain('<input type="hidden" name="more" value="1">');
    expect(await form("filter=p1")).not.toContain('name="more"');
    // The form sent with an empty text asks for the open list again.
    const cleared = await fx
      .handler()(request(`/site/${SITE}?tab=pages&more=1&filter=`))
      .text();
    expect(paths(cleared)).toHaveLength(25);
    expect(list(cleared)).toContain('<a class="more-row open"');
  });

  test("R287: more and filter belong to the Pages tab; another value, a repeat or a text too long is a bad parameter", () => {
    const q = (query: string) => parseQuery(new URLSearchParams(query));
    expect(q("tab=pages&more=1")).toMatchObject({ ok: true, more: true });
    expect(q("tab=pages&filter=%20Blog%20")).toMatchObject({ ok: true, filter: "Blog" });
    expect(q("tab=pages&filter=")).toMatchObject({ ok: true, filter: undefined });
    for (const [query, parameter] of [
      ["tab=pages&more=0", "more"],
      ["more=1", "more"],
      ["tab=pages&more=1&more=1", "more"],
      ["filter=a", "filter"],
      ["tab=health&filter=a", "filter"],
      ["tab=pages&filter=a&filter=b", "filter"],
      [`tab=pages&filter=${"a".repeat(1025)}`, "filter"],
    ] as const) {
      expect(q(query)).toEqual({ ok: false, parameter });
    }
  });

  test("R165: most changed ranks by the size of the change among pages in both ranges, the others last, and the rank in the CSV stays the views rank", async () => {
    seedPages([
      { path: "/big", now: 100, before: 90 },
      { path: "/triple", now: 30, before: 10 },
      { path: "/half", now: 20, before: 40 },
      { path: "/flat", now: 15, before: 15 },
      { path: "/new", now: 12, before: 0 },
      { path: "/small", now: 8, before: 7 },
    ]);
    expect(paths(await pages())).toEqual(["/big", "/triple", "/half", "/flat", "/new", "/small"]);
    const body = await pages("?order=changed");
    const list = pageListRows(body);
    // +200%, -50%, +14%, +11%, 0%; /new has no earlier figure and sorts last.
    expect(list.map((r) => r.path)).toEqual([
      "/triple",
      "/half",
      "/small",
      "/big",
      "/flat",
      "/new",
    ]);
    const csv = await fx
      .handler()(request(`/site/${SITE}?tab=pages&order=changed&format=csv`))
      .text();
    expect(
      csv
        .split("\r\n")
        .slice(2, 8)
        .map((l) => l.split(",")[0]),
    ).toEqual(["2", "3", "6", "1", "4", "5"]);
    expect(list.at(-1)?.change).toBe("new");
  });

  test("R165: a page only in the preceding range is not listed, and a page only in the range sorts after the pages in both under most changed", async () => {
    seedPages([
      { path: "/both", now: 10, before: 9 },
      { path: "/fresh", now: 50, before: 0 },
      { path: "/gone", now: 0, before: 50 },
    ]);
    const list = pageListRows(await pages("?order=changed"));
    expect(list.map((r) => r.path)).toEqual(["/both", "/fresh"]);
  });

  test("R165: the order is two links that keep the range, most viewed with no parameter", async () => {
    seedPages([{ path: "/a", now: 5, before: 5 }]);
    const body = await pages("?range=90d");
    const control = /<nav class="segmented"[^>]*>[\s\S]*?<\/nav>/.exec(body)?.[0] ?? "";
    expect(control).toContain(
      `<a href="/site/${SITE}?range=90d&amp;tab=pages" aria-current="true">Most viewed</a>`,
    );
    expect(control).toContain(
      `<a href="/site/${SITE}?range=90d&amp;tab=pages&amp;order=changed">Most changed</a>`,
    );
    const changed = await pages("?range=90d&order=changed");
    const marked = /<nav class="segmented"[^>]*>[\s\S]*?<\/nav>/.exec(changed)?.[0] ?? "";
    expect(marked).toContain('aria-current="true">Most changed</a>');
    expect(marked.match(/aria-current/g)).toHaveLength(1);
    // A row link goes to the path view with the range and without the order.
    expect(pageListRows(changed)[0]?.href).toBe(`/site/${SITE}?range=90d&page=%2Fa`);
  });

  test("R165: the header's range links, steps and tabs keep order=changed on the Pages tab and drop it elsewhere", async () => {
    seedPages([{ path: "/a", now: 5, before: 5 }]);
    const body = await pages("?order=changed");
    const links = [...body.matchAll(/href="([^"]*)"/g)].map((m) =>
      (m[1] ?? "").replaceAll("&amp;", "&"),
    );
    expect(links).toContain(`/site/${SITE}?range=7d&tab=pages&order=changed`);
    expect(links).toContain(`/site/${SITE}?tab=pages&order=changed`);
    // The other tabs and a path view do not carry it.
    expect(links).toContain(`/site/${SITE}`);
    expect(links).toContain(`/site/${SITE}?tab=health`);
    expect(links.filter((l) => l.includes("page=")).every((l) => !l.includes("order="))).toBe(true);
    // Most viewed is the one link that drops it on the Pages tab.
    expect(links).toContain(`/site/${SITE}?tab=pages`);
    // The site switcher keeps it on the Pages list and not on the other tabs.
    const form = /<form class="switcher"[\s\S]*?<\/form>/.exec(body)?.[0] ?? "";
    expect(form).toContain('<input type="hidden" name="order" value="changed">');
    const traffic = await getTabs(fx.handler(), `/site/${SITE}`, ["traffic"]);
    expect(traffic.body).not.toContain('name="order"');
  });

  test("R165: the list holds at most 200 rows while the count, total and shares still count every page", async () => {
    const values = Array.from({ length: 230 }, (_, i) => ({
      value: `/p${String(i).padStart(3, "0")}`,
      perDay: 300 - i,
    }));
    seed(START, DUE, values);
    const body = await pages("?more=1");
    const rows = pageListRows(body);
    expect(rows).toHaveLength(200);
    expect(rows[199]?.path).toBe("/p199");
    // The 30 pages beyond the limit are in the total, so the first share (in the CSV) is of all 230.
    const total = values.reduce((sum, v) => sum + v.perDay, 0) * DAYS;
    const csv = await fx
      .handler()(request(`/site/${SITE}?tab=pages&format=csv`))
      .text();
    expect(csv.split("\r\n")[2]?.split(",").at(-1)).toBe(
      ((300 * DAYS * 100) / total).toFixed(1).replace(/\.0$/, ""),
    );
    const listed = values.slice(0, 200).reduce((sum, v) => sum + v.perDay, 0) * DAYS;
    expect(body.replace(/<[^>]*>/g, "")).toContain(
      `${listed.toLocaleString("en-US")} page views on listed pages`,
    );
  });

  test("R165: order accepts changed on the Pages tab only, and any other value or a repeat is a bad parameter", async () => {
    const q = (query: string) => parseQuery(new URLSearchParams(query));
    expect(q("tab=pages&order=changed")).toMatchObject({ ok: true, order: "changed" });
    expect(q("tab=pages")).toMatchObject({ ok: true, order: undefined });
    for (const query of [
      "tab=pages&order=viewed",
      "tab=pages&order=",
      "tab=pages&order=Changed",
      "order=changed",
      "tab=health&order=changed",
      "tab=pages&order=changed&order=changed",
    ]) {
      expect(q(query)).toEqual({ ok: false, parameter: "order" });
    }
    const refused = await getTabs(fx.handler(), `/site/${SITE}?order=secret`, ["pages"]);
    expect(refused.response.status).toBe(400);
    expect(refused.body).toContain("The parameter order is not valid (V301).");
    expect(refused.body).not.toContain("secret");
  });

  test("R165: the one page footer says what the figures are, before the UTC sentence and the one status link, on the Pages tab only", async () => {
    seedPages([{ path: "/a", now: 5, before: 5 }]);
    const body = await pages();
    const footer = /<footer>[\s\S]*?<\/footer>/.exec(body)?.[0] ?? "";
    expect(body.match(/<footer>/g)).toHaveLength(1);
    expect(footer).toContain(
      "<p>Page views of HTML pages answered successfully. A page outside a day&#39;s top 200 is not listed for that day.</p>",
    );
    expect(footer.indexOf("answered successfully")).toBeLessThan(
      footer.indexOf("Every day is a UTC day."),
    );
    expect(footer.match(/Collection status/g)).toHaveLength(1);
    expect(body).not.toContain("page-foot");
    const traffic = await getTabs(fx.handler(), `/site/${SITE}`, ["traffic"]);
    expect(traffic.body).not.toContain("answered successfully");
  });

  test("R165: the Pages tab holds no coverage block, no watched paths and no table", async () => {
    seedPages([{ path: "/a", now: 5, before: 5 }]);
    const body = await pages();
    expect(body).not.toContain("Lists cover complete days:");
    expect(body).not.toContain('<section id="watched"');
    expect(body).not.toContain("<table");
    expect(body).not.toContain("rank-bar");
  });
});
