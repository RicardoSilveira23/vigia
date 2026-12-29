import { describe, expect, test } from "bun:test";
import { html } from "./html";
import { band, barRow, openList, spoken } from "./lists";

const rows = (count: number) => Array.from({ length: count }, (_, i) => html`row ${i + 1}`);

/** The list in one line: a row by its number, a button by its width and words. */
const drawn = (markup: { text: string }) =>
  [
    ...markup.text.matchAll(
      /<li>row (\d+)<\/li>|<li class="rest ?(\w*)" id="([^"]*)"><details><summary>([^<]*)</g,
    ),
  ].map(([, row, width, id, words]) => row ?? [id, width, words].filter(Boolean).join("|"));

describe("rows and bands", () => {
  const row = { href: null, name: "Google", visits: 496, whole: 3300 };
  const width = (visits: number, whole: number) =>
    /<svg width="([^"]*)"/.exec(barRow({ ...row, visits, whole }).text)?.[1];

  test("R515: a row's bar is as long as its share", () => {
    expect(barRow(row).text).toContain('<span class="part">15%</span>');
    expect(width(496, 3300)).toBe("15.03%");
    expect([width(1, 101), width(1, 100), width(7, 7)]).toEqual(["0.99%", "1%", "100%"]);
    expect(barRow({ ...row, visits: 1, whole: 101 }).text).toContain(">under 1%<");
    expect([width(0, 0), width(9, 7)]).toEqual(["0%", "100%"]);
  });

  test("R541: a row leads to its source, or is text; what is in its name is escaped", () => {
    expect(barRow({ ...row, href: "/a?b=1&c=2" }).text).toStartWith(
      '<a class="src" href="/a?b=1&amp;c=2">',
    );
    expect(barRow(row).text).toStartWith('<div class="src">');
    expect(barRow({ ...row, name: "<b>x" }).text).toContain('<b class="nm">&lt;b&gt;x</b>');
  });

  test("R513: a row says its change after its name, and nothing where there is none", () => {
    const say = (moved: string, added: string | null) => {
      const words = { moved, added };
      const { text } = barRow({ ...row, change: { shown: words, full: words } });
      return [...text.matchAll(/<span class="change">([^<]*)</g)].map((m) => m[1]);
    };
    expect(say("30 more", "and 344 new")).toEqual(["30 more", "and 344 new"]);
    expect(say("new", null)).toEqual(["new"]);
    expect(say("", null)).toEqual([]);
    expect(barRow(row).text).not.toContain("change");
  });

  test("R517: a shortened figure is spoken in full", () => {
    expect(spoken("99,999", "99,999").text).toBe("99,999");
    expect(barRow({ ...row, visits: 99_999 }).text).toContain('<span class="count">99,999</span>');
    expect(barRow({ ...row, visits: 100_000 }).text).toContain(
      '<span class="count"><span aria-hidden="true">100K</span><span class="sr">100,000</span></span>',
    );
  });

  test("R541: a band has its parts in the order given, each named under it with its share", () => {
    const { text } = band("Browsers", [
      { name: "Chrome", visits: 199 },
      { name: "<Other>", visits: 1 },
    ]);
    expect(text).toContain("<h3>Browsers</h3>");
    expect(text).toContain('aria-hidden="true"><svg width="99.5%"/><svg width="0.5%"/></div>');
    expect(text).toContain("<li>Chrome <b>100%</b></li><li>&lt;Other&gt; <b>under 1%</b></li>");
    expect(text).not.toContain("style");
  });
});

describe("openList", () => {
  test("R541c: up to one row past the first ones all stand there, without a button", () => {
    for (const count of [1, 8, 9]) {
      const seen = drawn(openList(rows(count), { id: "country" }));
      expect(seen).toEqual(Array.from({ length: count }, (_, i) => String(i + 1)));
    }
    expect(drawn(openList(rows(7), { id: "campaign", first: 6 }))).toHaveLength(7);
  });

  test("R541c: from two rows left one button after the first rows says how many", () => {
    const seen = drawn(openList(rows(10), { id: "country" }));
    expect(seen.slice(7)).toEqual(["8", "rest-country|Show 2 more", "9", "10"]);
    const many = drawn(openList(rows(101), { id: "campaign", first: 6 }));
    expect(many[6]).toBe("rest-campaign|Show 95 more");
    expect(many).toHaveLength(102);
  });

  test("R541c: a list with another number when wide has a button for each width", () => {
    const pages = (count: number) =>
      drawn(
        openList(rows(count), {
          id: "pages",
          first: { narrow: 8, wide: 10 },
          words: (left, all) => `Show ${left} of ${all}`,
        }),
      );
    expect(pages(9)).toHaveLength(9);
    expect(pages(11).slice(7)).toEqual([
      "8",
      "rest-pages-narrow|narrow|Show 3 of 11",
      "9",
      "10",
      "11",
    ]);
    expect(pages(12).slice(7)).toEqual([
      "8",
      "rest-pages-narrow|narrow|Show 4 of 12",
      "9",
      "10",
      "rest-pages-wide|wide|Show 2 of 12",
      "11",
      "12",
    ]);
  });
});
