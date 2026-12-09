import { describe, expect, test } from "bun:test";
import { MIN_VIEWS, type Mover, rankMovers, SHOWN_MOVERS } from "./movers";

const m = (path: string, now: number, before: number, site = "a.example.com"): Mover => ({
  site,
  path,
  now,
  before,
});

describe("rising and falling pages", () => {
  test("R267: rising ranks by page views times the page's own change, falling by the most negative", () => {
    const pages = [
      m("/big-small-gain", 1000, 900), // +11.1% -> 11111
      m("/small-big-gain", 100, 25), // +300% -> 30000
      m("/drop", 400, 800), // -50% -> -20000
      m("/slip", 1000, 1100), // -9.1% -> -9091
      m("/flat", 500, 500),
    ];
    expect(rankMovers(pages, "rising").map((r) => r.path)).toEqual([
      "/small-big-gain",
      "/big-small-gain",
    ]);
    expect(rankMovers(pages, "falling").map((r) => r.path)).toEqual(["/drop", "/slip"]);
  });

  test("R267: only a page that grew rises and only one that shrank falls, whatever its site did", () => {
    const pages = [m("/up", 150, 100), m("/down", 80, 100), m("/flat", 100, 100)];
    expect(rankMovers(pages, "rising").map((r) => [r.path, r.score])).toEqual([["/up", 7500]]);
    expect(rankMovers(pages, "falling").map((r) => [r.path, r.score])).toEqual([["/down", -1600]]);
  });

  test("R267: a page qualifies with 50 page views in the range, not with 49", () => {
    expect(MIN_VIEWS).toBe(50);
    const pages = [m("/49", 49, 10), m("/50", 50, 10)];
    expect(rankMovers(pages, "rising").map((r) => r.path)).toEqual(["/50"]);
    // The floor counts the range, not the preceding range.
    expect(rankMovers([m("/was-big", 40, 500)], "falling")).toEqual([]);
  });

  test("R267: a page with no page views before has no change and is not ranked", () => {
    expect(rankMovers([m("/new", 500, 0)], "rising")).toEqual([]);
  });

  test("R267: equal scores go to the page with more page views, then site, then path", () => {
    // 100 x +100 = 10000 and 200 x +50 = 10000: the larger page views first.
    const pages = [
      m("/small", 100, 50),
      m("/large", 200, 133.33333333333334),
      m("/z", 100, 50, "b.example.com"),
      m("/b", 100, 50),
      m("/a", 100, 50),
    ];
    const tied = rankMovers(
      pages.filter((p) => p.path !== "/large"),
      "rising",
    ).map((r) => `${r.site} ${r.path}`);
    expect(tied).toEqual([
      "a.example.com /a",
      "a.example.com /b",
      "a.example.com /small",
      "b.example.com /z",
    ]);
    const mixed = rankMovers([m("/two", 200, 100), m("/one", 100, 25)], "rising");
    // 200 x 100 = 20000, 100 x 300 = 30000: no tie, the score decides.
    expect(mixed.map((r) => r.path)).toEqual(["/one", "/two"]);
    const equal = rankMovers([m("/p", 100, 50), m("/q", 400, 320)], "rising");
    // 100 x 100 = 10000 and 400 x 25 = 10000: the larger page views first.
    expect(equal.map((r) => r.path)).toEqual(["/q", "/p"]);
  });

  test("R267: a list has at most four rows", () => {
    expect(SHOWN_MOVERS).toBe(4);
    const pages = Array.from({ length: 9 }, (_, i) => m(`/p${i}`, 100 + i, 50));
    expect(rankMovers(pages, "rising")).toHaveLength(4);
  });

  test("R267: with nothing that qualifies a list is empty", () => {
    expect(rankMovers([], "rising")).toEqual([]);
    expect(rankMovers([m("/up", 100, 50)], "falling")).toEqual([]);
  });
});
