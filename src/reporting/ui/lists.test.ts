import { describe, expect, test } from "bun:test";
import { html } from "./html";
import { band, barRow, openList, spoken } from "./lists";

const rows = (count: number) =>
  Array.from({ length: count }, (_, i) => ({ name: `name ${i + 1}`, row: html`row ${i + 1}` }));

/** The list in one line: a row by its number, a button by its width and words. */
const drawn = (markup: { text: string }) =>
  [
    ...markup.text.matchAll(
      /<li data-row="name \d+">row (\d+)<\/li>|<li class="rest ?(\w*)" id="([^"]*)"><details><summary>([^<]*)</g,
    ),
  ].map(([, row, width, id, words]) => row ?? [id, width, words].filter(Boolean).join("|"));

describe("rows and bands", () => {
  const row = { href: null, name: "Google", visits: 496, whole: 3300, days: [null, 0, 496] };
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
      '<a class="src" href="/a?b=1&amp;c=2" data-days="- 0 496">',
    );
    expect(barRow(row).text).toStartWith('<div class="src" data-days="- 0 496">');
    expect(barRow({ ...row, name: "<b>x" }).text).toContain('<b class="nm">&lt;b&gt;x</b>');
  });

  test("R512: a row says its change after its name, and nothing where there is none", () => {
    const say = (words: string) => {
      const { text } = barRow({ ...row, change: { shown: words, full: words } });
      return [...text.matchAll(/<span class="change">([^<]*)</g)].map((m) => m[1]);
    };
    expect(say("30 more")).toEqual(["30 more"]);
    expect(say("")).toEqual([]);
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
    const { text } = band("browser", "Browsers", [
      { name: "Chrome", visits: 199, days: [199, 0] },
      { name: "<Other>", visits: 1, days: [0, 1] },
    ]);
    expect(text).toContain("<h3>Browsers</h3>");
    expect(text).toContain('aria-hidden="true"><svg width="99.5%"/><svg width="0.5%"/></div>');
    expect(text).toContain(
      '<li data-days="199 0" data-name="Chrome">Chrome <b>100%</b></li><li data-days="0 1" data-name="&lt;Other&gt;">&lt;Other&gt; <b>under 1%</b></li>',
    );
    expect(text).not.toContain("style");
  });
});

describe("openList", () => {
  test("R560: a row carries the name it is known by on another screen, escaped", () => {
    const { text } = openList([{ name: 'a "b"', row: html`one` }], { id: "source" });
    expect(text).toContain('<li data-row="a &quot;b&quot;">one</li>');
  });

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
