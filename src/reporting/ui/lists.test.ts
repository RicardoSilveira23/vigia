import { describe, expect, test } from "bun:test";
import { html } from "./html";
import { openList } from "./lists";

const rows = (count: number) => Array.from({ length: count }, (_, i) => html`row ${i + 1}`);

/** The list in one line: a row by its number, a button by its width and words. */
const drawn = (markup: { text: string }) =>
  [
    ...markup.text.matchAll(
      /<li>row (\d+)<\/li>|<li class="rest ?(\w*)" id="([^"]*)"><details><summary>([^<]*)</g,
    ),
  ].map(([, row, width, id, words]) => row ?? [id, width, words].filter(Boolean).join("|"));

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
