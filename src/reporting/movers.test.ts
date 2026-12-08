import { describe, expect, test } from "bun:test";
import { logScale, MIN_VIEWS, type Mover, rankMovers, SHOWN_MOVERS } from "./movers";

const m = (
  path: string,
  now: number,
  before: number,
  siteChange = 0,
  site = "a.example.com",
): Mover => ({
  site,
  path,
  now,
  before,
  siteChange,
});

describe("rising and falling pages", () => {
  test("R267: rising ranks by page views times the change beyond the site's, falling by the most negative", () => {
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

  test("R267: the score is the difference from the site's change, in percentage points", () => {
    // The site is up 100%: a page up 100% is level, up 150% rises, up 50% falls.
    const pages = [
      m("/level", 200, 100, 100),
      m("/more", 250, 100, 100),
      m("/less", 150, 100, 100),
    ];
    expect(rankMovers(pages, "rising").map((r) => [r.path, r.score])).toEqual([["/more", 12500]]);
    expect(rankMovers(pages, "falling").map((r) => [r.path, r.score])).toEqual([["/less", -7500]]);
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
      m("/z", 100, 50, 0, "b.example.com"),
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
    const mixed = rankMovers([m("/two", 200, 100, 50), m("/one", 100, 25, 100)], "rising");
    // 200 x 50 = 10000, 100 x 200 = 20000: no tie, the score decides.
    expect(mixed.map((r) => r.path)).toEqual(["/one", "/two"]);
    const equal = rankMovers([m("/p", 100, 50), m("/q", 200, 100, 50)], "rising");
    // 100 x 100 = 10000 and 200 x 50 = 10000: the larger page views first.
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

describe("the dot scale", () => {
  test("R268: the smallest figure of the list is at 0, the largest at 1, between them on log10", () => {
    const at = logScale([10, 100, 1000, 10_000]);
    expect(at(10)).toBe(0);
    expect(at(10_000)).toBe(1);
    expect(at(100)).toBeCloseTo(1 / 3, 10);
    expect(at(1000)).toBeCloseTo(2 / 3, 10);
  });

  test("R268: equal growth is equal length", () => {
    const at = logScale([50, 500, 5000]);
    expect(at(500) - at(50)).toBeCloseTo(at(5000) - at(500), 10);
  });

  test("R268: a list of one figure sits in the middle", () => {
    expect(logScale([70, 70])(70)).toBe(0.5);
  });
});
