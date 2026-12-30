import { describe, expect, test } from "bun:test";
import type { Site } from "../../store";
import { rangeAt } from "../dates";
import { OTHER, type SitePage } from "../queries";
import { firstPages, movedPages, pageList, topPageRows } from "./page-list";

const range = rangeAt("30d", "2026-12-18", 0);
/** The first counted day of a screen that shows older sites too. */
const since = "2026-01-01";
const site = (host: string): Site => ({ id: 1, host, addedAt: 0, lastHitAt: 0 }) as Site;
const EXAMPLE = site("example.com");

/** A page with `now` visits against `before`, or without a change when that is null. */
function row(name: string, now: number, before: number | null, extra: Partial<SitePage> = {}) {
  const compared = before === null ? null : now;
  const page: SitePage = {
    ...{ name, visits: now, pageViews: now, days: [], site: EXAMPLE, title: null },
    ...{ comparedVisits: compared, previousVisits: before, newVisits: 0, since: "2026-01-01" },
    ...extra,
  };
  return page;
}

const text = (markup: string) => markup.replace(/<span class="sr">.*?<\/span>/g, "");
/** Each row as its address, name, second line, and what stands at its end. */
const drawn = ({ text: markup }: { text: string }) =>
  [
    ...markup.matchAll(/<(?:a|div) class="page-row"(?: href="([^"]*)")?[^>]*>(.*?)<\/(?:a|div)>/g),
  ].map(([, href, inside = ""]) => [
    href ?? null,
    ...[...text(inside).matchAll(/<(?:strong|small|b)[^>]*>(.*?)<\/(?:strong|small|b)>/g)].map(
      ([, words = ""]) => words.replace(/<[^>]*>/g, ""),
    ),
  ]);
const list = (rows: readonly SitePage[], overAll = false) =>
  pageList({ rows, range, since, overAll, head: { title: "Most visited pages" } });
const pages = (count: number) => Array.from({ length: count }, (_, i) => row(`/p${i}`, 9, 9));

describe("a row of a page", () => {
  test("R560: a row is known by its host and path, not by its title; the sum of the rest is one", () => {
    const rows = [
      row("/", 9, 9, { title: "Home" }),
      row("/", 9, 9, { title: "Home", site: site("app.example.com") }),
      row("/blog", 9, 9, { title: "Blog" }),
      row(OTHER, 9, 9, { site: null }),
    ];
    const names = [...list(rows).text.matchAll(/<li data-row="([^"]*)">/g)].map(([, name]) => name);
    expect(names).toEqual(["example.com/", "app.example.com/", "example.com/blog", OTHER]);
  });

  test("R518: it is named by its title over its address, or by its path over its host", () => {
    const rows = [
      row("/", 9, 9, { title: "Home" }),
      row("/", 9, 9),
      row("/blog", 9, 9, { title: "Blog" }),
      row("/blog", 9, 9),
      row("/<b>", 9, 9, { title: "<i>x</i>" }),
    ];
    const names = (overAll: boolean) =>
      drawn(list(rows, overAll)).map(([, ...of]) => of.slice(0, 2));
    const paths = [
      ["Blog", "example.com/blog"],
      ["/blog", "example.com"],
      ["&lt;i&gt;x&lt;/i&gt;", "example.com/&lt;b&gt;"],
    ];
    expect(names(false)).toEqual([["Home", "example.com"], ["Home page", "example.com"], ...paths]);
    expect(names(true)).toEqual([
      ["example.com", "Home page"],
      ["example.com", "Home page"],
      ...paths,
    ]);
  });

  test("R510, R512: under its visits stands the change in visits, new, or nothing", () => {
    const rows = [
      row("/a", 236, 194),
      row("/b", 200, 215),
      row("/c", 7, 7),
      row("/d", 81, null, { since: "2026-11-28", newVisits: 81 }),
      row("/e", 5, null, { since: "2026-11-10", newVisits: 5 }),
    ];
    expect(drawn(list(rows)).map((cells) => cells.slice(3))).toEqual([
      ["236", "42 more"],
      ["200", "15 fewer"],
      ["7", "the same"],
      ["81", "new"],
      ["5", ""],
    ]);
    // Colour is for the lists that are about the change.
    expect(list(rows).text).not.toMatch(/class="[^"]*\b(up|down)\b/);
  });

  test("R531: the most visited pages carry their days, the pages that changed most do not", () => {
    const moved = row("/a", 90, 10, { days: [40, null, 50] });
    expect(list([moved]).text).toContain('data-days="40 - 50"');
    const [rose] = movedPages({ rose: [moved], fell: [] }, { range, since });
    expect(rose?.text).toContain("80 more");
    expect(rose?.text).not.toContain("data-days");
  });

  test("R517: from 100,000 up its figures are short, and spoken in full", () => {
    const { text: markup } = list([row("/", 1_423_000, 1_100_000)]);
    expect(markup).toContain(
      '<b><span aria-hidden="true">1.42M</span><span class="sr">1,423,000</span></b>',
    );
    expect(markup).toContain(
      '<small><span aria-hidden="true">323K more</span><span class="sr">323,000 more</span></small>',
    );
    expect(list([row("/", 99_999, 99_999)]).text).not.toContain('class="sr"');
  });

  test("R513: Other leads nowhere, and over several sites says the change of those counted before", () => {
    const other = (now: number, before: number, newVisits: number) =>
      row(OTHER, now, before, { site: null, newVisits });
    expect(drawn(list([other(9, 4, 0), other(9, 4, 12), other(0, 0, 7)], true))).toEqual([
      [null, OTHER, "9", "5 more"],
      [null, OTHER, "9", "5 more"],
      [null, OTHER, "0", "new"],
    ]);
  });

  test("R503: it leads to the page's screen at the same range", () => {
    const back = rangeAt("7d", "2026-12-18", 2);
    const { text: markup } = pageList({
      rows: [row("/a b", 1, 1)],
      range: back,
      since,
      head: { title: "" },
    });
    expect(markup).toContain('href="/sites/example.com/pages/a%20b?r=7d&amp;back=2"');
  });
});

describe("the lists of pages", () => {
  const buttons = ({ text: markup }: { text: string }) =>
    [...markup.matchAll(/id="(rest-[^"]*)"><details><summary>([^<]*)</g)].map((m) => m.slice(1));

  test("R541c: 8 pages stand there, 10 when wide, and a button says how many are left", () => {
    expect(buttons(list(pages(24)))).toEqual([
      ["rest-pages-narrow", "Show 16 more pages"],
      ["rest-pages-wide", "Show 14 more pages"],
    ]);
    expect(drawn(list(pages(24)))).toHaveLength(24);
    expect(buttons(list(pages(11)))).toEqual([["rest-pages-narrow", "Show 3 more pages"]]);
    expect(buttons(list(pages(9)))).toEqual([]);
  });

  test("R540: a site's screen has the first 6 and a link to them all", () => {
    const first = firstPages(pages(20), { range, since }, "/pages?site=example.com");
    expect(drawn(first)).toHaveLength(6);
    expect(buttons(first)).toEqual([]);
    expect(first.text).toContain('href="/pages?site=example.com" aria-label="All pages">All<');
  });

  test("V1: Overview has its 12 rows without a button, a root page named by its host", () => {
    const top = topPageRows([row("/", 9, 9, { title: "Home" }), ...pages(11)], { range, since });
    expect(drawn(top)).toHaveLength(12);
    expect(drawn(top)[0]?.slice(1)).toEqual(["example.com", "Home page", "9", "the same"]);
    expect(buttons(top)).toEqual([]);
  });

  test("R541b: what rose and what fell say the change alone, in colour; an empty list is left out", () => {
    const rose = [row("/a", 236, 194)];
    const fell = [row("/b", 0, 15)];
    const both = movedPages({ rose, fell }, { range, since });
    expect(both).toHaveLength(1);
    const markup = both[0]?.text ?? "";
    expect([...markup.matchAll(/<h2[^>]*>([^<]*)</g)].map((m) => m[1])).toEqual([
      "More visits than before",
      "Fewer visits than before",
    ]);
    expect(markup).toContain('<b class="moved up">42 more</b>');
    expect(markup).toContain('<b class="moved down">15 fewer</b>');
    const [one] = movedPages({ rose: [], fell }, { range, since });
    expect(one?.text).not.toContain("More visits");
    expect(movedPages({ rose: [], fell: [] }, { range, since })).toEqual([]);
  });
});
