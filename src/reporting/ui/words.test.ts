import { describe, expect, test } from "bun:test";
import { SIZES } from "../../ingest/rules/lists/browsers";
import { formatNumber, headlineFigure, rowFigure } from "./format";
import {
  changeOf,
  changeTone,
  changeWords,
  listName,
  pageName,
  rowChangeWords,
  screenChangeWords,
  share,
  shareWhole,
  sitesChangeWords,
} from "./words";

const range = { from: "2026-11-19", to: "2026-12-18" };
const counted = (since: string | null) => ({ comparedVisits: null, previousVisits: null, since });

describe("changes", () => {
  test("R510: a change is a number of visits in words", () => {
    expect(changeWords(86)).toBe("86 more");
    expect(changeWords(-6)).toBe("6 fewer");
    expect(changeWords(0)).toBe("the same");
    expect(changeWords(1)).toBe("1 more");
    expect(changeWords(-142_000)).toBe("142K fewer");
    expect(changeWords(-142_000, formatNumber)).toBe("142,000 fewer");
  });

  test("R510: the change is that of the compared spans, and none without them", () => {
    expect(changeOf({ comparedVisits: 90, previousVisits: 100 })).toEqual({
      diff: -10,
      before: 100,
    });
    expect(changeOf({ comparedVisits: null, previousVisits: null })).toBeNull();
  });

  test("R511: coloured from 3 visits", () => {
    expect(changeTone({ diff: 2, before: 0 })).toBeNull();
    expect(changeTone({ diff: 3, before: 0 })).toBe("up");
    expect(changeTone({ diff: -2, before: 10 })).toBeNull();
    expect(changeTone({ diff: -3, before: 10 })).toBe("down");
    expect(changeTone({ diff: 0, before: 0 })).toBeNull();
  });

  test("R511: and from a tenth of the visits before", () => {
    expect(changeTone({ diff: 9, before: 100 })).toBeNull();
    expect(changeTone({ diff: 10, before: 100 })).toBe("up");
    expect(changeTone({ diff: -10, before: 101 })).toBeNull();
    expect(changeTone({ diff: -11, before: 101 })).toBe("down");
  });

  test("R512: without a change a row that began inside the range is new", () => {
    expect(rowChangeWords(counted("2026-11-28"), range)).toBe("new");
    expect(rowChangeWords(counted("2026-11-19"), range)).toBe("new");
    expect(rowChangeWords(counted("2026-12-18"), range)).toBe("new");
    expect(rowChangeWords(counted("2026-11-18"), range)).toBe("");
    expect(rowChangeWords(counted("2026-12-19"), range)).toBe("");
    expect(rowChangeWords(counted(null), range)).toBe("");
    expect(
      rowChangeWords({ comparedVisits: 5, previousVisits: 1, since: "2026-11-28" }, range),
    ).toBe("4 more");
  });

  test("R512: a screen says since when, or that nothing is earlier", () => {
    const say = (since: string | null) => screenChangeWords(counted(since), range, "2026-12-18");
    expect(say("2026-11-28")).toBe("Counted since 28 Nov");
    expect(say("2026-11-18")).toBe("Nothing earlier to compare with");
    expect(say(null)).toBe("Nothing earlier to compare with");
    expect(
      screenChangeWords({ comparedVisits: 7, previousVisits: 7, since: null }, range, "2026-12-18"),
    ).toBe("the same");
  });

  test("R512: a date of another year names it", () => {
    expect(screenChangeWords(counted("2026-11-28"), range, "2027-01-02")).toBe(
      "Counted since 28 Nov 2026",
    );
  });

  test("R513: over several sites the change and the new visits are said apart", () => {
    expect(sitesChangeWords({ diff: 99, before: 500 }, 817)).toEqual({
      moved: "99 more",
      added: "and 817 new",
    });
    expect(sitesChangeWords({ diff: 0, before: 500 }, 1).added).toBe("and 1 new");
    expect(sitesChangeWords({ diff: -4, before: 500 }, 0).added).toBeNull();
    expect(sitesChangeWords({ diff: 4, before: 5 }, 100_000).added).toBe("and 100K new");
  });
});

describe("shares", () => {
  test("R515: whole percent, and under 1%", () => {
    expect(share(1, 101)).toBe("under 1%");
    expect(share(1, 100)).toBe("1%");
    expect(share(0, 100)).toBe("0%");
    expect(share(0, 0)).toBe("0%");
    expect(share(1, 3)).toBe("33%");
    expect(share(5, 5)).toBe("100%");
  });

  test("R515: of the list, but of all visits for campaigns and pages", () => {
    const rows = [{ visits: 3 }, { visits: 1 }];
    for (const kind of ["referrer", "country", "size", "browser", "system"] as const) {
      expect(shareWhole(kind, rows, 10)).toBe(4);
    }
    expect(shareWhole("campaign", rows, 10)).toBe(10);
    expect(shareWhole("page", rows, 10)).toBe(10);
  });
});

describe("names", () => {
  test("R516: no referrer is Typed or unknown", () => {
    expect(listName("referrer", "Direct")).toBe("Typed or unknown");
    expect(listName("referrer", "")).toBe("Typed or unknown");
    expect(listName("referrer", "Other")).toBe("Other");
    expect(listName("campaign", "Direct")).toBe("Direct");
  });

  test("R516: screen sizes keep their names, Large screen and Unknown included", () => {
    expect(SIZES.map((size) => listName("size", size))).toEqual([
      "Phone",
      "Tablet",
      "Laptop",
      "Large screen",
      "Unknown",
    ]);
  });

  test("R518: a page is its title over its address", () => {
    const page = { host: "example.com", path: "/blog", title: "Blog" };
    expect(pageName(page)).toEqual({ name: "Blog", under: "example.com/blog" });
    expect(pageName(page, true)).toEqual({ name: "Blog", under: "example.com/blog" });
    expect(pageName({ ...page, path: "/" })).toEqual({ name: "Blog", under: "example.com" });
  });

  test("R518: without a title, the path over the host", () => {
    const page = { host: "example.com", path: "/blog", title: null };
    expect(pageName(page)).toEqual({ name: "/blog", under: "example.com" });
    expect(pageName({ ...page, title: "" }, true)).toEqual({
      name: "/blog",
      under: "example.com",
    });
    expect(pageName({ ...page, path: "/" })).toEqual({
      name: "Home page",
      under: "example.com",
    });
  });

  test("R518: over all sites a root page is its host, Home page under it", () => {
    for (const title of ["Welcome", null]) {
      expect(pageName({ host: "example.com", path: "/", title }, true)).toEqual({
        name: "example.com",
        under: "Home page",
      });
    }
  });
});

describe("shortened figures", () => {
  test("R517: rows shorten from 100,000", () => {
    expect(rowFigure(0)).toBe("0");
    expect(rowFigure(99_999)).toBe("99,999");
    expect(rowFigure(100_000)).toBe("100K");
    expect(rowFigure(142_499)).toBe("142K");
    expect(rowFigure(142_500)).toBe("143K");
  });

  test("R517: rounding up goes into the next unit", () => {
    expect(rowFigure(999_499)).toBe("999K");
    expect(rowFigure(999_500)).toBe("1.00M");
    expect(rowFigure(999_950)).toBe("1.00M");
    expect(rowFigure(1_420_000)).toBe("1.42M");
    expect(rowFigure(9_994_999)).toBe("9.99M");
    expect(rowFigure(9_995_000)).toBe("10.0M");
    expect(rowFigure(19_400_000)).toBe("19.4M");
  });

  test("R517: a headline shortens from 10,000,000", () => {
    expect(headlineFigure(100_000)).toBe("100,000");
    expect(headlineFigure(9_999_999)).toBe("9,999,999");
    expect(headlineFigure(10_000_000)).toBe("10.0M");
    expect(headlineFigure(14_249_000)).toBe("14.2M");
  });
});
