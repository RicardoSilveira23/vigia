import { describe, expect, test } from "bun:test";
import type { Dimension, NameDayFigures } from "../../store";
import { rangeAt } from "../dates";
import {
  capRows,
  DIRECT,
  isSource,
  type ListRow,
  listedName,
  listRows,
  mostNewVisits,
  NO_NAME,
  OTHER,
  sortRows,
} from "./lists";

const row = (name: string, visits: number, pageViews = visits) => ({ name, visits, pageViews });
const names = (rows: readonly { name: string }[]) => rows.map((r) => r.name);

test("R21, R44: the names are those ingest stores and the lists show", () => {
  expect([OTHER, NO_NAME, DIRECT]).toEqual(["Other", "", "Direct"]);
});

describe("listRows", () => {
  const TODAY = "2026-03-15";
  const on = (day: string, name: string, visits: number, pageViews = visits): NameDayFigures => ({
    name,
    day,
    visits,
    pageViews,
  });
  /** The rows of a 7-day list whose figures all fall on today, without their days. */
  const listed = (dimension: Dimension, figures: readonly [string, number, number][]) =>
    listRows(
      dimension,
      figures.map(([name, visits, pageViews]) => on(TODAY, name, visits, pageViews)),
      rangeAt("7d", TODAY),
      "2026-01-01",
    ).map(({ name, visits, pageViews }) => row(name, visits, pageViews));

  test("R44: no referrer becomes Direct, added to a row already named so", () => {
    expect(
      listed("referrer", [
        [NO_NAME, 2, 5],
        ["Google", 4, 4],
        [DIRECT, 1, 3],
      ]),
    ).toEqual([row("Google", 4), row(DIRECT, 3, 8)]);
    expect(listedName("referrer", NO_NAME)).toBe(DIRECT);
  });

  test("R44: referrers without a direct visit get no Direct row", () => {
    expect(listed("referrer", [["Google", 4, 4]])).toEqual([row("Google", 4)]);
    expect(listed("referrer", [])).toEqual([]);
  });

  test("R44: no campaign is left out, and other lists pass unchanged", () => {
    const figures: [string, number, number][] = [
      [NO_NAME, 2, 2],
      ["launch", 1, 1],
    ];
    expect(listed("campaign", figures)).toEqual([row("launch", 1)]);
    expect(listed("country", figures)).toEqual([row(NO_NAME, 2), row("launch", 1)]);
  });

  test("R44: a name without a visit is no row, and rows are sorted with Other last", () => {
    expect(
      listed("page", [
        [OTHER, 9, 9],
        ["/b", 2, 2],
        ["/seen", 0, 4],
        ["/a", 2, 3],
        ["/c", 5, 5],
      ]).map((r) => r.name),
    ).toEqual(["/c", "/a", "/b", OTHER]);
  });

  test("R535, R537: a row has a figure for each day, none for a day not counted, and they add up to it", () => {
    const figures = [
      on("2026-03-10", "/a", 7),
      on("2026-03-12", "/a", 2, 3),
      on("2026-03-15", "/a", 1, 1),
      on("2026-03-14", "/b", 4),
      // Outside the range.
      on("2026-03-16", "/a", 9),
    ];
    expect(listRows("page", figures, rangeAt("7d", TODAY), "2026-03-11")).toEqual([
      { ...row("/b", 4), days: [null, null, 0, 0, 0, 4, 0] },
      { ...row("/a", 3, 4), days: [null, null, 0, 2, 0, 0, 1] },
    ]);
  });

  test("R537: on 12 months a row has a figure for each month", () => {
    const figures = [
      on("2026-03-15", "/a", 3),
      on("2026-02-28", "/a", 2),
      on("2026-02-01", "/a", 1),
      on("2026-01-31", "/a", 5),
    ];
    // Counted from the middle of January: that month has a figure, December none.
    const [a] = listRows("page", figures, rangeAt("12m", TODAY), "2026-01-20");
    expect(a).toEqual({ ...row("/a", 11), days: [...Array(9).fill(null), 5, 3, 3] });
  });
});

test("R415: a source is any name but Other, none, the site itself and the instance's sites", () => {
  const hosts = ["docs.example.com", "www.example.com"];
  expect(isSource("referrer", "Google", hosts)).toBe(true);
  for (const name of [NO_NAME, OTHER, "This site", "example.com"])
    expect([name, isSource("referrer", name, hosts)]).toEqual([name, false]);
  expect(isSource("campaign", "example.com", hosts)).toBe(true);
});

test("R44: rows go by visits, then name, with Other last, whatever order they come in", () => {
  const sorted = [row("d", 9), row("a", 5), row("b", 5), row("c", 5), row(OTHER, 50)];
  expect(names(sortRows(sorted))).toEqual(["d", "a", "b", "c", OTHER]);
  expect(names(sortRows(sorted.toReversed()))).toEqual(["d", "a", "b", "c", OTHER]);
});

describe("mostNewVisits", () => {
  const most = (now: Record<string, number>, before: Record<string, number> = {}) =>
    mostNewVisits(new Map(Object.entries(now)), new Map(Object.entries(before)));

  test("R57: it is the largest rise, not the most visits, and a new name rose from 0", () => {
    expect(most({ a: 100, b: 9, c: 5 }, { a: 98, b: 2 })).toBe("b");
    expect(most({ a: 3, b: 9 }, { a: 1, b: 2 })).toBe("b");
    expect(most({ b: 9, a: 3 }, { a: 1, b: 2 })).toBe("b");
  });

  test("R57: a tie goes to the first by name, in either order", () => {
    expect(most({ a: 4, b: 4 })).toBe("a");
    expect(most({ b: 4, a: 4 })).toBe("a");
  });

  test("R57: nothing is named without a rise, and never Other", () => {
    expect(most({ a: 4, b: 1 }, { a: 4, b: 2 })).toBeNull();
    expect(most({ [OTHER]: 9 })).toBeNull();
    expect(most({ [OTHER]: 9, a: 1 })).toBe("a");
  });
});

describe("capRows", () => {
  const row = (name: string, visits: number, pageViews = visits, days = [visits]): ListRow => ({
    name,
    visits,
    pageViews,
    days,
  });

  test("R44: a list no longer than the limit stays as it is", () => {
    const rows = [row("a", 3), row("b", 2)];
    expect(capRows(rows, 2)).toEqual({ rows, folded: false });
  });

  test("R44: past the limit the rest folds into one Other row, last, with its own figures", () => {
    const rows = [row("a", 9, 10), row(OTHER, 7, 8), row("b", 5, 6), row("c", 3, 4)];
    expect(capRows(rows, 3)).toEqual({
      rows: [row("a", 9, 10), row("b", 5, 6), row(OTHER, 10, 12)],
      folded: true,
    });
    expect(capRows(rows, 0).rows).toEqual([row(OTHER, 24, 28)]);
  });

  test("R537: the row the rest folds into has their figures day by day", () => {
    const rows = [
      row("a", 9, 9, [4, 5]),
      row("b", 3, 3, [0, 3]),
      row("c", 2, 2, [2, 0]),
      row(OTHER, 6, 6, [1, 5]),
    ];
    expect(capRows(rows, 2).rows).toEqual([rows[0] as ListRow, row(OTHER, 11, 11, [3, 8])]);
    const uncounted = [null, 1] as unknown as number[];
    expect(
      capRows([row("a", 1, 1, uncounted), row("b", 1, 1, uncounted)], 1).rows[0]?.days,
    ).toEqual([null, 2]);
  });
});
