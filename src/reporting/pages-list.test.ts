import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { CSS, SCRIPT } from "./assets";
import { SHOWN_PAGES } from "./pages-list";
import { parseQuery } from "./rules";
import { seedBreakdown } from "./seed";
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
  test("R165: every page has its rank, trend, page views, share and change, and links to its path view", async () => {
    seedPages([
      { path: "/a", now: 30, before: 10 },
      { path: "/b", now: 10, before: 20 },
      { path: "/c", now: 5, before: 5 },
    ]);
    const body = await pages();
    expect(pageListRows(body)).toEqual([
      {
        rank: "1",
        path: "/a",
        views: String(30 * DAYS),
        share: "66.7%",
        change: "↗ +200%",
        href: `/site/${SITE}?page=%2Fa`,
      },
      {
        rank: "2",
        path: "/b",
        views: String(10 * DAYS),
        share: "22.2%",
        change: "↘ -50%",
        href: `/site/${SITE}?page=%2Fb`,
      },
      {
        rank: "3",
        path: "/c",
        views: String(5 * DAYS),
        share: "11.1%",
        change: "→ 0%",
        href: `/site/${SITE}?page=%2Fc`,
      },
    ]);
    // One trend of bars per row, named by its page, the last bar in the accent colour.
    expect(body.match(/<svg class="row-trend"/g)).toHaveLength(3);
    expect(body).toContain("<title>Page views per day for /a</title>");
    expect(body).toContain('<path class="last"');
    // The head: the count of pages with the page views, the days the lists cover, the column heads.
    const text = body.replace(/<[^>]*>/g, "");
    expect(text).toContain(`3 pages ${(45 * DAYS).toLocaleString("en-US")} page views`);
    expect(text).toContain("17 Dec 2023 to 13 Jan 2024 · lists cover complete days");
    expect(text).toContain("#Page30 daysViewsShareChange");
    // The path view of a row answers.
    expect(fx.handler()(request(`/site/${SITE}?page=%2Fa`)).status).toBe(200);
  });

  test("R165: the trend of a page is on the page's own scale and the page's days are the ranking list's", async () => {
    const third = new Date("2023-12-20T00:00:00Z");
    seed(START, third, [{ value: "/a", perDay: 9 }]);
    seed(third, DUE, [{ value: "/a", perDay: 3 }]);
    const body = await pages();
    // 28 bars on 96 px on a count axis of 12 (R242): the first three days 15 high, the rest a third of it.
    expect(body).toMatch(/<path class="bars" d="M0\.5 5h2\.43v15h-2\.43z/);
    expect(body).toContain("v5h-2.43z");
  });

  test("R165: ten rows are shown, then a control that names how many more there are and opens them without script", async () => {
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
    expect(list(body)).not.toMatch(/<(?:input|button)[^>]* hidden/);
    const [before = "", after = ""] = list(body).split('<ol class="page-rows page-rest">');
    expect(pageListRows(`${before}</section>`)).toHaveLength(10);
    expect(pageListRows(`<section id="pages">${after}`)).toHaveLength(15);
    expect(after).toContain(
      '<label class="more-row" for="more-pages"><span class="when-closed">Show 15 more pages</span><span class="when-open">Show fewer</span><svg class="chev" viewBox="0 0 10 10" width="10" height="10" aria-hidden="true" focusable="false"><path d="M2 3.5l3 3 3-3"/></svg></label>',
    );
    // The control is the board's one full-width row at the bottom: closed it names the rest, checked it offers to close.
    expect(CSS).toContain(".more-toggle:checked ~ .page-rest { display: grid; }");
    expect(CSS).toContain(".more-toggle:checked ~ .more-row .when-open { display: inline; }");
    expect(after.indexOf('<label class="more-row"')).toBeGreaterThan(after.indexOf("</ol>"));
    // Keyboard focus on the hidden checkbox rings the label row.
    expect(CSS).toContain(
      ".more-toggle:focus-visible ~ .more-row { outline: 2px solid var(--accent);",
    );
    // Every page is in the document, so the list is whole without script.
    expect(paths(body)).toHaveLength(25);
  });

  test("R165: ten pages or fewer have no control, and one page more says page, not pages", async () => {
    seedPages(Array.from({ length: 10 }, (_, i) => ({ path: `/p${i}`, now: 10 + i, before: 5 })));
    expect(list(await pages())).not.toContain("more-toggle");
    fx.close();
    fx = fixture();
    seedPages(Array.from({ length: 11 }, (_, i) => ({ path: `/p${i}`, now: 10 + i, before: 5 })));
    expect(list(await pages())).toContain("Show 1 more page<");
  });

  test("R165: a row the filter hides takes no space, though the rows are grids", () => {
    // The script sets `hidden` on the list items; a display rule on them would otherwise beat it.
    expect(CSS).toMatch(/\.page-rows > li \{ display: grid;/);
    expect(CSS).toMatch(/\.page-rows > li\[hidden\][^{]*\{ display: none; \}/);
  });

  test("R165: the filter is made by the script; without it no field is served and the whole list opens", async () => {
    seedPages(Array.from({ length: 12 }, (_, i) => ({ path: `/p${i}`, now: 10 + i, before: 5 })));
    const body = await pages();
    expect(list(body)).not.toMatch(/type="search"|Filter pages/);
    // Each row names its path in a cell the script reads; a line for no match is served hidden.
    expect(body.match(/<span class="c-path trunc">/g)).toHaveLength(12);
    expect(body).toContain('<p class="no-match" role="status" hidden>No page matches</p>');
    expect(SCRIPT).toContain('document.querySelectorAll("[data-pages]")');
    expect(SCRIPT).toContain('name.textContent = "Filter pages"');
    expect(SCRIPT).toContain('input.placeholder = "Filter pages"');
    expect(SCRIPT).toContain('.querySelector(".c-path")).toLowerCase().includes(typed)');
    // The filter opens the rest while it narrows, and the style sheet keeps a hidden row hidden.
    expect(SCRIPT).toContain('more.checked = typed !== "" || wasOpen');
    expect(CSS).toContain(".pages.filtering .more-row { display: none; }");
    expect(CSS).toContain(".no-match[hidden] { display: none; }");
  });

  test("R165: most changed ranks by the size of the change among pages in both ranges, the others last, and the rank stays the views rank", async () => {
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
    expect(list.map((r) => r.rank)).toEqual(["2", "3", "6", "1", "4", "5"]);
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
    const body = await pages();
    const rows = pageListRows(body);
    expect(rows).toHaveLength(200);
    expect(rows[199]?.path).toBe("/p199");
    // The 30 pages beyond the limit are in the total, so the first share is of all 230.
    const total = values.reduce((sum, v) => sum + v.perDay, 0) * DAYS;
    expect(rows[0]?.share).toBe(`${((300 * DAYS * 100) / total).toFixed(1)}%`);
    expect(body.replace(/<[^>]*>/g, "")).toContain(`${total.toLocaleString("en-US")} page views`);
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
