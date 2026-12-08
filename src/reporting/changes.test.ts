import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { DAY_MS } from "../collection/window";
import { pathChangeText } from "./path-changes";
import { seedBreakdown } from "./seed";
import { formatNumber } from "./series";
import {
  type Fixture,
  fixture,
  getTabs,
  hours,
  pageListRows,
  readMarks,
  request,
} from "./test-support";

// The fake clock starts at 2024-01-15T12:00:00Z. The default range (30 days) is 2023-12-17 up to
// 2024-01-15; the days due are those before 2024-01-14, so 28 days. The range before it starts on
// 2023-11-17, and its first 28 days are the ones compared.
const DAYS = 28;
const BEFORE = new Date("2023-11-17T00:00:00Z");
const START = new Date("2023-12-17T00:00:00Z");
const DUE = new Date("2024-01-14T00:00:00Z");
const SITE = "example.com";
const OTHER = "blog.example.com";

let fx: Fixture;
beforeEach(() => {
  fx = fixture();
});
afterEach(() => fx.close());

type Values = { value: string; perDay: number }[];

function seed(
  site: string,
  breakdown: string,
  from: Date,
  to: Date,
  values: Values,
  extra: { sampled?: boolean; incompleteDays?: string[] } = {},
) {
  seedBreakdown(fx.store, { site, breakdown, from, to, values, ...extra });
}

/** The two ranges of the default view: `before` for the preceding one, `now` for the range. */
function seedBoth(site: string, before: Values, now: Values, breakdown = "path") {
  seed(site, breakdown, BEFORE, START, before);
  seed(site, breakdown, START, DUE, now);
}

async function overview(path = "/") {
  const response = fx.handler()(request(path));
  return { response, body: await response.text() };
}

/** One site's page views per hour in each range of the default view: the site's own change. */
function totals(site: string, before = 1, now = 1, from = "2023-11-17T00:00:00Z") {
  const rows = hours(site, from, "2024-01-15T11:00:00Z");
  const start = START.getTime();
  fx.store.writeHourly(
    rows.map((r) => ({
      ...r,
      pageViews: Date.parse(r.hour) < start ? before : now,
    })),
    undefined,
  );
}

function section(markup: string, id: "rising" | "falling" = "rising"): string {
  return new RegExp(`<section id="${id}"[^>]*>[\\s\\S]*?</section>`).exec(markup)?.[0] ?? "";
}

interface ChangeRow {
  readonly path: string;
  readonly site: string;
  readonly views: string;
  readonly change: string;
  readonly cls: string;
  readonly href: string | null;
}

function changeRows(markup: string): ChangeRow[] {
  return [
    ...readMarks(markup).matchAll(/<li><(a|div) class="mover-row"([^>]*)>([\s\S]*?)<\/\1><\/li>/g),
  ].map((m) => {
    const text = (cls: string) =>
      (
        new RegExp(`<span class="${cls}[^"]*">([\\s\\S]*?)</span>(?:</span>)?\\n`).exec(
          m[3] ?? "",
        )?.[1] ?? ""
      )
        .replace(/<span class="visually-hidden">[^<]*<\/span>/g, "")
        .replace(/<[^>]*>/g, "")
        .trim();
    return {
      path: text("c-path"),
      site: text("c-site"),
      views: text("c-views"),
      change: text("c-change"),
      cls: /<span class="c-change">[\s\S]*?<span class="chg ([^"]*)"/.exec(m[3] ?? "")?.[1] ?? "",
      href:
        /href="([^"]*)"/
          .exec(m[2] ?? "")?.[1]
          ?.replaceAll("&amp;", "&")
          .replaceAll("&#39;", "'") ?? null,
    };
  });
}

/** The path, page views and change of each row of the Pages list. */
function pageRows(markup: string): string[][] {
  return pageListRows(markup).map((r) => [r.path, r.views, r.change]);
}

describe("Rising and Falling", () => {
  test("R267: Rising and Falling rank by page views times the change beyond the site's own, four rows at most, with page, site, figure and change, linking to the path view", async () => {
    totals(SITE);
    seedBoth(
      SITE,
      [
        { value: "/a", perDay: 10 },
        { value: "/b", perDay: 60 },
        { value: "/c", perDay: 5 },
        { value: "/d", perDay: 4 },
        { value: "/e", perDay: 2 },
        { value: "/f", perDay: 20 },
        { value: "/g", perDay: 40 },
        { value: "/flat", perDay: 5 },
      ],
      [
        { value: "/a", perDay: 30 },
        { value: "/b", perDay: 30 },
        { value: "/c", perDay: 10 },
        { value: "/d", perDay: 6 },
        { value: "/e", perDay: 3 },
        { value: "/f", perDay: 21 },
        { value: "/g", perDay: 20 },
        { value: "/flat", perDay: 5 },
      ],
    );
    const { response, body } = await overview();
    expect(response.status).toBe(200);
    // Scores: /a 168000, /c 28000, /d 8400, /e 4200, /f 2940 (cut at four); a page that did not change is not listed.
    const rising = changeRows(section(body, "rising"));
    expect(rising.map((r) => r.path)).toEqual(["/a", "/c", "/d", "/e"]);
    expect(rising[0]).toEqual({
      path: "/a",
      site: `${SITE}, itself 0%`,
      views: formatNumber(30 * DAYS),
      change: "↗ +200%",
      cls: "chg-pos",
      href: `/site/${SITE}?page=%2Fa`,
    });
    // Scores: /b -42000, /g -28000.
    expect(changeRows(section(body, "falling")).map((r) => [r.path, r.change])).toEqual([
      ["/b", "↘ -50%"],
      ["/g", "↘ -50%"],
    ]);
    expect(section(body, "rising")).toContain(
      '<h2>Rising <span class="unit">page views</span></h2><p class="aside">beyond the site&#39;s own change</p>',
    );
    expect(section(body, "falling")).toContain(
      '<h2>Falling <span class="unit">page views</span></h2><p class="aside">against the period before</p>',
    );
    // The old section is gone, and both cards sit under the site rows.
    expect(body).not.toContain("path-changes");
    expect(body).not.toContain("changed most");
    expect(body.indexOf('<section id="sites" class="card rows-end">')).toBeLessThan(
      body.indexOf('<section id="rising"'),
    );
  });

  test("R267: a page that grows with its site is neither rising nor falling; one that grows less than its site falls", async () => {
    // The site doubles.
    totals(SITE, 1, 2);
    seedBoth(
      SITE,
      [
        { value: "/same", perDay: 10 },
        { value: "/more", perDay: 10 },
        { value: "/less", perDay: 10 },
      ],
      [
        { value: "/same", perDay: 20 },
        { value: "/more", perDay: 25 },
        { value: "/less", perDay: 15 },
      ],
    );
    const { body } = await overview();
    const rising = changeRows(section(body, "rising"));
    expect(rising.map((r) => [r.path, r.site, r.change])).toEqual([
      ["/more", `${SITE}, itself +100%`, "↗ +150%"],
    ]);
    const falling = changeRows(section(body, "falling"));
    expect(falling.map((r) => [r.path, r.change])).toEqual([["/less", "↗ +50%"]]);
  });

  test("R267: a page with 49 page views in the range is left out, one with 50 is listed", async () => {
    totals(SITE);
    totals(OTHER);
    const week = (from: Date) => new Date(from.getTime() + 7 * DAY_MS);
    seed(OTHER, "path", BEFORE, week(BEFORE), [{ value: "/edge49", perDay: 2 }]);
    seed(OTHER, "path", START, week(START), [{ value: "/edge49", perDay: 7 }]);
    seed(SITE, "path", BEFORE, new Date(BEFORE.getTime() + 5 * DAY_MS), [
      { value: "/edge50", perDay: 4 },
    ]);
    seed(SITE, "path", START, new Date(START.getTime() + 5 * DAY_MS), [
      { value: "/edge50", perDay: 10 },
    ]);
    const rows = changeRows(section((await overview()).body));
    expect(rows.map((r) => [r.path, r.site.split(",")[0], r.views])).toEqual([
      ["/edge50", SITE, "50 (incomplete)"],
    ]);
  });

  test("R267: a page with no page views before the range has no change to rank", async () => {
    totals(SITE);
    seedBoth(SITE, [{ value: "/old", perDay: 5 }], [{ value: "/new", perDay: 30 }]);
    const { body } = await overview();
    expect(changeRows(section(body, "rising"))).toEqual([]);
    expect(changeRows(section(body, "falling"))).toEqual([]);
  });

  test("R267: the lists run over all sites, each page with its own site's change", async () => {
    totals(SITE);
    totals(OTHER, 1, 2);
    seedBoth(SITE, [{ value: "/one", perDay: 2 }], [{ value: "/one", perDay: 4 }]);
    seedBoth(OTHER, [{ value: "/two", perDay: 3 }], [{ value: "/two", perDay: 9 }]);
    const rows = changeRows(section((await overview()).body));
    // /two: 252 page views, +200% against its site's +100%: 25200. /one: 112, +100% against 0: 11200.
    expect(rows.map((r) => [r.path, r.site, r.href])).toEqual([
      ["/two", `${OTHER}, itself +100%`, `/site/${OTHER}?page=%2Ftwo`],
      ["/one", `${SITE}, itself 0%`, `/site/${SITE}?page=%2Fone`],
    ]);
  });

  test("R269: an empty list says that no page with 50 page views or more rose, or fell", async () => {
    totals(SITE);
    seedBoth(SITE, [{ value: "/a", perDay: 2 }], [{ value: "/a", perDay: 20 }]);
    const risingOnly = await overview();
    expect(section(risingOnly.body, "falling")).toContain(
      '<p class="note">No page with 50 page views or more fell.</p>',
    );
    expect(section(risingOnly.body, "falling")).not.toContain("<li>");
    fx.close();
    fx = fixture();
    totals(SITE);
    seedBoth(SITE, [{ value: "/a", perDay: 20 }], [{ value: "/a", perDay: 2 }]);
    const fallingOnly = await overview();
    expect(section(fallingOnly.body, "rising")).toContain(
      '<p class="note">No page with 50 page views or more rose.</p>',
    );
    expect(changeRows(section(fallingOnly.body, "falling")).map((r) => r.path)).toEqual(["/a"]);
  });

  test("R268: a row draws the preceding figure hollow and the current one filled on one log scale shared by the list, with both figures in its text alternative", async () => {
    totals(SITE);
    seedBoth(
      SITE,
      [
        { value: "/a", perDay: 10 },
        { value: "/e", perDay: 2 },
      ],
      [
        { value: "/a", perDay: 30 },
        { value: "/e", perDay: 3 },
      ],
    );
    const { body } = await overview();
    const part = section(body, "rising");
    const dots = [
      ...part.matchAll(/<svg class="dots"[^>]*aria-label="([^"]*)">([\s\S]*?)<\/svg>/g),
    ];
    expect(dots.map((d) => d[1])).toEqual([
      "Page views: 280 before, 840 now",
      "Page views: 56 before, 84 now",
    ]);
    expect(part).toContain('role="img"');
    const x = (svg: string, cls: "was" | "is") =>
      Number(new RegExp(`<circle class="${cls}" cx="([\\d.]+)"`).exec(svg)?.[1]);
    // The smallest figure of the list (56) is at the left end, the largest (840) at the right end.
    expect(x(dots[1]?.[2] ?? "", "was")).toBe(4);
    expect(x(dots[0]?.[2] ?? "", "is")).toBe(116);
    // Hollow is the preceding figure, left of the filled one.
    expect(x(dots[0]?.[2] ?? "", "was")).toBeLessThan(x(dots[0]?.[2] ?? "", "is"));
    expect(dots[0]?.[2]).toContain('<circle class="was"');
    // 280 lies at log10(280/56) / log10(840/56) of the way.
    const at = Math.log10(280 / 56) / Math.log10(840 / 56);
    expect(x(dots[0]?.[2] ?? "", "was")).toBeCloseTo(4 + at * 112, 0);
  });

  test("R263: a row's change takes the positive or negative colour only beyond 5 points from its site's change, and keeps its arrow and sign", async () => {
    totals(SITE);
    seedBoth(
      SITE,
      [
        { value: "/big", perDay: 10 },
        { value: "/near", perDay: 25 },
        { value: "/drop", perDay: 60 },
        { value: "/shy", perDay: 25 },
      ],
      [
        { value: "/big", perDay: 30 },
        { value: "/near", perDay: 26 },
        { value: "/drop", perDay: 30 },
        { value: "/shy", perDay: 24 },
      ],
    );
    const { body } = await overview();
    expect(changeRows(section(body, "rising")).map((r) => [r.path, r.change, r.cls])).toEqual([
      ["/big", "↗ +200%", "chg-pos"],
      ["/near", "↗ +4%", "chg-flat"],
    ]);
    expect(changeRows(section(body, "falling")).map((r) => [r.path, r.change, r.cls])).toEqual([
      ["/drop", "↘ -50%", "chg-neg"],
      ["/shy", "↘ -4%", "chg-flat"],
    ]);
    // The totals keep R149: the sites' own change is coloured whatever it is next to.
    expect(body).toContain('class="chg chg-flat"');
  });

  test("R62: with no preceding range or no path data the cards are one line each", async () => {
    totals(SITE);
    seedBoth(SITE, [{ value: "/a", perDay: 1 }], [{ value: "/a", perDay: 5 }]);
    const all = section((await overview("/?range=all")).body);
    expect(all).toContain("no preceding range");
    expect(changeRows(all)).toEqual([]);
    // The card's subtitle and the one line.
    expect(all.match(/<p[ >]/g)).toHaveLength(2);
    expect(all).not.toContain("<li>");
    // A site with no stored path list: the cards say so, and the overview still renders.
    fx.close();
    fx = fixture();
    const none = await overview();
    expect(none.response.status).toBe(200);
    for (const id of ["rising", "falling"] as const) {
      const line = section(none.body, id);
      expect(line).toContain("no path data");
      expect(line.match(/<p[ >]/g)).toHaveLength(2);
      expect(line).not.toContain("<li>");
    }
  });

  test("R62: a path in only one of the two ranges counts as zero in the other", async () => {
    totals(SITE);
    const crowd: Values = Array.from({ length: 60 }, (_, i) => ({
      value: `/c${String(i).padStart(2, "0")}`,
      perDay: 100 - i,
    }));
    // /gone is stored in the preceding range only. /deep is the 60th of the range but the first of
    // the preceding range, so its sum in the range is read though it is not in that top 50.
    seedBoth(
      SITE,
      [{ value: "/gone", perDay: 500 }, { value: "/deep", perDay: 400 }, ...crowd],
      [{ value: "/fresh", perDay: 300 }, { value: "/deep", perDay: 1 }, ...crowd],
    );
    const { body } = await overview();
    // Neither /gone nor /deep reaches 50 page views in the range, and /fresh has none before.
    expect(changeRows(section(body, "falling")).map((r) => r.path)).not.toContain("/gone");
    expect(changeRows(section(body, "falling")).map((r) => r.path)).not.toContain("/deep");
    expect(changeRows(section(body, "rising")).map((r) => r.path)).not.toContain("/fresh");
  });

  test("R62: the link keeps the range and its end day and drops the measure", async () => {
    totals(SITE, 1, 1, "2023-07-01T00:00:00Z");
    seed(SITE, "path", new Date("2023-07-01T00:00:00Z"), new Date("2023-10-03T00:00:00Z"), [
      { value: "/a b", perDay: 10 },
    ]);
    seed(SITE, "path", new Date("2023-10-03T00:00:00Z"), new Date("2024-01-01T00:00:00Z"), [
      { value: "/a b", perDay: 30 },
    ]);
    const { body } = await overview("/?range=90d&end=2023-12-31&measure=bytes");
    expect(changeRows(section(body)).map((r) => r.href)).toEqual([
      `/site/${SITE}?range=90d&end=2023-12-31&page=${encodeURIComponent("/a b")}`,
    ]);
  });

  test("R52: a path is shown as text, and one no address can carry is not linked", async () => {
    totals(SITE);
    const scripty = `/<script>alert(1)</script>"'`;
    seedBoth(
      SITE,
      [
        { value: scripty, perDay: 1 },
        { value: "no-slash", perDay: 1 },
      ],
      [
        { value: scripty, perDay: 9 },
        { value: "no-slash", perDay: 8 },
      ],
    );
    const { body } = await overview();
    const part = section(body);
    expect(part).not.toContain("<script>");
    expect(part).toContain("&lt;script&gt;");
    const rows = changeRows(part);
    expect(rows.map((r) => r.path)).toEqual([
      "/&lt;script&gt;alert(1)&lt;/script&gt;&quot;&#39;",
      "no-slash",
    ]);
    expect(rows[0]?.href).toBe(`/site/${SITE}?page=${encodeURIComponent(scripty)}`);
    expect(rows[1]?.href).toBeNull();
  });

  test("R41: a change that rests on a sampled or partial sum, on either side, carries the mark; beside a partial figure the word is said once, by the figure", async () => {
    totals(SITE);
    totals(OTHER);
    // Sampled only before the range: the figure of the range is exact, the change is an estimate.
    seed(SITE, "path", BEFORE, START, [{ value: "/a", perDay: 10 }], { sampled: true });
    seed(SITE, "path", START, DUE, [{ value: "/a", perDay: 20 }]);
    // A day of the range that is not complete: the change is partial.
    seed(OTHER, "path", BEFORE, START, [{ value: "/b", perDay: 10 }]);
    seed(OTHER, "path", START, DUE, [{ value: "/b", perDay: 40 }], {
      incompleteDays: ["2024-01-12"],
    });
    const { body } = await overview();
    const rows = changeRows(section(body));
    const byPath = new Map(rows.map((r) => [r.path, r]));
    expect(byPath.get("/a")?.views).toBe(String(20 * DAYS));
    expect(byPath.get("/a")?.change).toBe("↗ ~+100% (estimate)");
    expect(byPath.get("/b")?.views).toBe(`${formatNumber(40 * (DAYS - 1))} (incomplete)`);
    expect(byPath.get("/b")?.change).toBe("↗ +300%");
    expect(body).toContain("Estimates are marked ~ and (estimate).");
  });
});

describe("the change column of the Pages list", () => {
  test("R32: the Pages list shows each path's change against the preceding range over the same number of days", async () => {
    seedBoth(
      SITE,
      [
        { value: "/triple", perDay: 10 },
        { value: "/half", perDay: 60 },
        { value: "/flat", perDay: 5 },
      ],
      [
        { value: "/triple", perDay: 30 },
        { value: "/half", perDay: 30 },
        { value: "/flat", perDay: 5 },
        { value: "/fresh", perDay: 1 },
      ],
    );
    const { body } = await getTabs(fx.handler(), `/site/${SITE}`, ["pages"]);
    expect(pageRows(body)).toEqual([
      ["/half", String(30 * DAYS), "↘ -50%"],
      ["/triple", String(30 * DAYS), "↗ +200%"],
      ["/flat", String(5 * DAYS), "→ 0%"],
      ["/fresh", String(DAYS), "new"],
    ]);
  });

  test("R32: the change is of the figure that ranks the list, and a range with no preceding range says so", async () => {
    seedBoth(SITE, [{ value: "/a", perDay: 100 }], [{ value: "/a", perDay: 1 }]);
    seedBoth(SITE, [{ value: "/a", perDay: 10 }], [{ value: "/a", perDay: 20 }], "browser_path");
    const { body } = await getTabs(fx.handler(), `/site/${SITE}`, ["pages"]);
    expect(pageRows(body)[0]).toEqual(["/a", String(20 * DAYS), "↗ +100%"]);
    // The range all starts at the oldest stored hour.
    fx.store.writeHourly(hours(SITE, "2023-11-17T00:00:00Z", "2023-11-17T01:00:00Z"), undefined);
    const all = await getTabs(fx.handler(), `/site/${SITE}?range=all`, ["pages"]);
    expect(pageRows(all.body)[0]?.at(-1)).toBe("no preceding range");
  });

  test("R41: the change of a path carries the mark of a sampled or partial sum, on either side", async () => {
    seed(SITE, "path", BEFORE, START, [{ value: "/a", perDay: 10 }], { sampled: true });
    seed(SITE, "path", START, DUE, [{ value: "/a", perDay: 20 }], {
      incompleteDays: ["2024-01-12"],
    });
    const { body, response } = await getTabs(fx.handler(), `/site/${SITE}`, ["pages"]);
    expect(response.status).toBe(200);
    expect(pageRows(body)[0]).toEqual([
      "/a",
      `${20 * (DAYS - 1)} (incomplete)`,
      "↗ ~+100% (estimate)",
    ]);
    expect(body).toContain("Estimates are marked ~ and (estimate).");
  });

  // The Traffic tab's figures table has its own change per bucket; it is not a list of values.
  test("R32: no other list has a change column", async () => {
    seedBoth(SITE, [{ value: "/a", perDay: 1 }], [{ value: "/a", perDay: 2 }], "path");
    seedBoth(SITE, [{ value: "C", perDay: 1 }], [{ value: "C", perDay: 2 }], "country");
    seedBoth(SITE, [{ value: "r", perDay: 1 }], [{ value: "r", perDay: 2 }], "browser_referrer");
    const { body } = await getTabs(fx.handler(), `/site/${SITE}`, ["visitors", "health"]);
    expect(body).not.toContain(">Change<");
  });
});

/** The change cell of a path in the Pages list. */
async function pagesChange(path: string, address: string): Promise<string | undefined> {
  const { body } = await getTabs(fx.handler(), address, ["pages"]);
  return pageRows(body)
    .find((r) => r[0] === path)
    ?.at(-1);
}

/** The change of the first row of the overview section. */
async function overviewChange(query: string): Promise<string | undefined> {
  return changeRows(section((await overview(`/?${query}`)).body))[0]?.change;
}

describe("the days that are compared", () => {
  test("R62: a preceding range that is stored in part is compared over the days both ranges hold", async () => {
    totals(SITE);
    // Only 12 of the 28 preceding days are stored: 2023-12-03 up to 2023-12-14.
    seed(SITE, "path", new Date("2023-12-03T00:00:00Z"), START, [{ value: "/a", perDay: 10 }]);
    seed(SITE, "path", START, DUE, [{ value: "/a", perDay: 20 }]);
    const [row] = changeRows(section((await overview()).body));
    // 12 paired days: 240 against 120, not 560 against 120.
    expect(row?.views).toBe("240 (incomplete)");
    expect(row?.change).toBe("↗ +100%");
    // The change keeps the word for readers of text only; the figure beside it shows the mark once.
    const raw = (await overview()).body;
    expect(raw).toContain('<span class="visually-hidden"> (incomplete)</span>');
    // On the Pages tab the figure is whole (only the earlier range is partial), so the change keeps its mark.
    expect(await pagesChange("/a", `/site/${SITE}`)).toBe("↗ +100% (incomplete)");
    const { body: page } = await getTabs(fx.handler(), `/site/${SITE}?page=%2Fa`, ["traffic"]);
    const body = readMarks(page);
    // R121 (amended by I6): the change sits beside the big figure of the path view, not in a tile.
    const tile = /<span class="figure-line">[^\n]*?<span class="chg [^"]*">([^<]*)<\/span>/;
    expect(tile.exec(body)?.[1]).toBe("↗ +100% (incomplete)");
  });

  test("R62: with no day complete in both ranges the path reads no earlier data and the site is left out", async () => {
    totals(SITE);
    seed(SITE, "path", new Date("2023-12-15T00:00:00Z"), START, [{ value: "/a", perDay: 10 }]);
    seed(SITE, "path", START, DUE, [{ value: "/a", perDay: 20 }]);
    expect(await pagesChange("/a", `/site/${SITE}`)).toBe("no earlier data");
    const part = section((await overview()).body);
    expect(changeRows(part)).toEqual([]);
    expect(part.match(/<p[ >]/g)).toHaveLength(2);
  });

  test("R165: a path the ranking list holds only before the range is no row of the Pages list, and has no page views to rank on the overview", async () => {
    totals(SITE);
    seed(SITE, "browser_path", BEFORE, START, [{ value: "/x", perDay: 40 }]);
    seed(SITE, "browser_path", START, DUE, [{ value: "/y", perDay: 5 }]);
    seed(SITE, "path", BEFORE, DUE, [{ value: "/x", perDay: 3 }]);
    expect(await pagesChange("/x", `/site/${SITE}`)).toBeUndefined();
    const { body } = await overview();
    expect(changeRows(section(body, "falling")).find((r) => r.path === "/x")).toBeUndefined();
  });

  test("R62: the overview and the Pages list agree at 7 days, with an end day and on a custom range", async () => {
    totals(SITE, 1, 1, "2023-10-01T00:00:00Z");
    seed(SITE, "path", new Date("2023-10-01T00:00:00Z"), new Date("2024-01-05T00:00:00Z"), [
      { value: "/a", perDay: 10 },
    ]);
    seed(SITE, "path", new Date("2024-01-05T00:00:00Z"), DUE, [{ value: "/a", perDay: 30 }]);
    // 7 days: the days 2024-01-08 up to 2024-01-14 are due, 6 of them; 2024-01-07 lies between the ranges.
    expect(await overviewChange("range=7d")).toBe("↗ +80%");
    expect(await pagesChange("/a", `/site/${SITE}?range=7d`)).toBe("↗ +80%");
    for (const query of [
      "range=30d&end=2024-01-10",
      "range=custom&from=2023-12-20&to=2024-01-05",
    ]) {
      const shown = await overviewChange(query);
      expect(shown).toMatch(/%/);
      expect(await pagesChange("/a", `/site/${SITE}?${query}`)).toBe(shown);
    }
  });
});

describe("the change of a path as a plain function", () => {
  test("R62: a path with no earlier page views is new, not a percentage", () => {
    expect(pathChangeText(5, 0)).toBe("new");
    expect(pathChangeText(0, 5)).toBe("-100.0%");
    expect(pathChangeText(15, 5)).toBe("+200.0%");
    expect(pathChangeText(0, 0)).toBe("n/a");
  });
});
