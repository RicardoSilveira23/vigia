import { describe, expect, test } from "bun:test";
import type { Dimension, NameDayFigures } from "../../store";
import { rangeAt } from "../dates";
import {
  type ChangedRow,
  capRows,
  changedRows,
  cutRows,
  DIRECT,
  isSource,
  type ListRow,
  listedName,
  listRows,
  mostMoved,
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

test("R541a: rows of several sites with the same visits go by what is given for their name", () => {
  const rows = [row("b", 5), row("a", 5), row(OTHER, 5), row("c", 6)];
  const key = ({ name }: { name: string }) => (name === "a" ? "z" : name);
  expect(names(sortRows(rows, key))).toEqual(["c", "b", "a", OTHER]);
});

describe("changedRows", () => {
  const range = rangeAt("7d", "2026-03-15");
  const on = (day: string, name: string, visits: number): NameDayFigures => ({
    name,
    day,
    visits,
    pageViews: visits * 2,
  });
  const byName = (rows: readonly ChangedRow[]) =>
    Object.fromEntries(rows.map(({ name, ...rest }) => [name, rest]));

  test("R541a, R513: names add up over the sites, the change apart from the visits that have none", () => {
    const rows = changedRows(
      "referrer",
      [
        {
          first: "2025-01-01",
          figures: [on("2026-03-09", "Google", 4), on("2026-03-15", "Google", 6)],
          compared: {
            before: [row("Google", 5), row("Google", 2), row("Bing", 3)],
            leftOut: [row("Google", 1)],
          },
        },
        {
          first: "2025-02-01",
          figures: [on("2026-03-15", "Google", 10), on("2026-03-15", NO_NAME, 1)],
          compared: { before: [row(NO_NAME, 8)], leftOut: [row("Google", 2)] },
        },
        {
          first: "2026-03-14",
          figures: [on("2026-03-14", "Google", 30), on("2026-03-15", "News", 7)],
          compared: null,
        },
      ],
      range,
    );
    const since = "2025-01-01";
    expect(byName(rows)).toEqual({
      Google: {
        visits: 50,
        pageViews: 100,
        days: [4, 0, 0, 0, 0, 30, 16],
        comparedVisits: 17,
        previousVisits: 7,
        newVisits: 30,
        since,
      },
      // One that fell to 0 stays, for the pages that fell most.
      Bing: {
        visits: 0,
        pageViews: 0,
        days: [0, 0, 0, 0, 0, 0, 0],
        comparedVisits: 0,
        previousVisits: 3,
        newVisits: 0,
        since,
      },
      Direct: {
        visits: 1,
        pageViews: 2,
        days: [0, 0, 0, 0, 0, 0, 1],
        comparedVisits: 1,
        previousVisits: 8,
        newVisits: 0,
        since,
      },
      News: {
        visits: 7,
        pageViews: 14,
        days: [0, 0, 0, 0, 0, 0, 7],
        comparedVisits: 0,
        previousVisits: 0,
        newVisits: 7,
        since,
      },
    });
  });

  test("R535, R541a: a day is not counted only when no site was, and without a comparison there is no change", () => {
    const young = { first: "2026-03-13", figures: [on("2026-03-15", "a", 2)], compared: null };
    const older = { first: "2026-03-11", figures: [], compared: null };
    const [alone] = changedRows("country", [young], range);
    expect(alone?.days).toEqual([null, null, null, null, 0, 0, 2]);
    expect(changedRows("country", [young, older], range)).toEqual([
      {
        ...row("a", 2, 4),
        days: [null, null, 0, 0, 0, 0, 2],
        comparedVisits: null,
        previousVisits: null,
        newVisits: 2,
        since: "2026-03-11",
      },
    ]);
    expect(changedRows("country", [], range)).toEqual([]);
  });

  test("R541: a visit without a campaign is in no row, in neither span", () => {
    const compared = { before: [row(NO_NAME, 5)], leftOut: [row(NO_NAME, 1)] };
    const figures = [on("2026-03-15", NO_NAME, 3)];
    expect(changedRows("campaign", [{ first: "2025-01-01", figures, compared }], range)).toEqual(
      [],
    );
  });

  test("R541: figures outside the range are in no row", () => {
    const figures = [on("2026-03-08", "a", 3), on("2026-03-16", "a", 3)];
    expect(
      changedRows("country", [{ first: "2025-01-01", figures, compared: null }], range),
    ).toEqual([]);
  });
});

/** A row of two days with its change: compared now, compared before and new. */
const changed = (
  name: string,
  visits: number,
  [now, before]: readonly [number | null, number | null] = [visits, 0],
  { fresh = 0, days = [0, visits], since = "2026-01-01" as string | null } = {},
): ChangedRow => ({
  ...row(name, visits),
  days,
  comparedVisits: now,
  previousVisits: before,
  newVisits: fresh,
  since,
});

describe("mostMoved", () => {
  const key = ({ name }: ChangedRow) => name;
  const moved = (rows: readonly ChangedRow[]) => {
    const { rose, fell } = mostMoved(rows, key);
    return [names(rose), names(fell)];
  };

  test("R541b: from 3 visits more or fewer, those at 0 now included", () => {
    expect(
      moved([
        changed("up 2", 9, [9, 7]),
        changed("up 3", 9, [9, 6]),
        changed("same", 5, [5, 5]),
        changed("down 2", 1, [1, 3]),
        changed("down 3", 0, [0, 3]),
      ]),
    ).toEqual([["up 3"], ["down 3"]]);
  });

  test("R541b: the 5 that moved most, the largest move first, then by name", () => {
    const by = (name: string, move: number) => changed(name, 100, [100 + move, 100]);
    const rises = [by("c", 4), by("b", 4), by("e", 9), by("a", 3), by("d", 5), by("f", 4)];
    const falls = [by("n", -4), by("m", -4), by("p", -9), by("l", -3), by("o", -5), by("q", -4)];
    expect(moved([...rises, ...falls])).toEqual([
      ["e", "d", "b", "c", "f"],
      ["p", "o", "m", "n", "q"],
    ]);
  });

  test("R404, R541b: neither Other nor a row without a comparison is among them", () => {
    const none = changed("new", 50, [null, null], { fresh: 50 });
    expect(moved([changed(OTHER, 50), changed(OTHER, 0, [0, 50]), none])).toEqual([[], []]);
  });
});

describe("cutRows", () => {
  const cut = (rows: readonly ChangedRow[], limit: number) => cutRows(rows, limit, (r) => r);

  test("R541, R541a: rows with visits are listed in order, Other last, and none is folded that fits", () => {
    const rows = [
      changed("b", 2),
      changed(OTHER, 9, [9, 4]),
      changed("gone", 0, [0, 7]),
      changed("a", 2),
      changed("c", 3),
    ];
    expect(cut(rows, 4)).toEqual([rows[4], rows[3], rows[0], rows[1]] as ChangedRow[]);
    expect(names(cut(rows, 3))).toEqual(["c", "a", OTHER]);
    expect(names(cut([changed("a", 1), changed("b", 1)], 2))).toEqual(["a", "b"]);
    expect(cut([changed("gone", 0), changed(OTHER, 0, [0, 3])], 3)).toEqual([]);
  });

  test("R541: with more kinds than parts the first stay and the rest is Other", () => {
    const kinds = ["a", "b", "c", "d", "e"].map((name, i) => changed(name, 9 - i));
    expect(names(cut(kinds, 5))).toEqual(["a", "b", "c", "d", "e"]);
    expect(names(cut([...kinds, changed("f", 1)], 5))).toEqual(["a", "b", "c", "d", OTHER]);
    // One Other of the list's own is a part too.
    expect(names(cut([...kinds, changed(OTHER, 1)], 5))).toEqual(["a", "b", "c", "d", OTHER]);
    expect(names(cut(kinds, 0))).toEqual([OTHER]);
  });

  test("R513, R541a: Other has the days and the change of all it folds, what fell to 0 included", () => {
    const rows = [
      changed("a", 9, [9, 9]),
      changed("b", 3, [2, 4], { fresh: 1, days: [1, 2], since: "2026-02-02" }),
      changed("c", 2, [null, null], { fresh: 2, days: [2, 0], since: null }),
      changed("gone", 0, [0, 7], { since: "2026-01-05" }),
      changed(OTHER, 5, [5, 1], { days: [4, 1], since: "2026-02-01" }),
    ];
    expect(cut(rows, 2)).toEqual([
      rows[0] as ChangedRow,
      changed(OTHER, 10, [7, 12], { fresh: 3, days: [7, 3], since: "2026-01-05" }),
    ]);
  });

  test("R541a: the Other rows of several sites are one, also when nothing else is folded", () => {
    const one = changed(OTHER, 2, [2, 3], { days: [1, 1] });
    const two = changed(OTHER, 4, [null, null], { fresh: 4, days: [0, 4] });
    const both = changed(OTHER, 6, [2, 3], { fresh: 4, days: [1, 5] });
    expect(cut([one, changed("a", 1), two], 2)).toEqual([changed("a", 1), both]);
    const none = changed(OTHER, 4, [null, null], { fresh: 4, since: null });
    expect(cut([none], 1)).toEqual([none]);
  });

  test("R541b: the folded row is made one of the list's own, and ties go by the key given", () => {
    const rows = [changed("a", 1), changed("b", 1), changed("c", 1)].map((r) => ({
      ...r,
      site: r.name === "a" ? 2 : 1,
    }));
    const listed = cutRows(
      rows,
      2,
      (r) => ({ ...r, site: 0 }),
      (r) => `${r.site} ${r.name}`,
    );
    expect(listed.map((r) => [r.name, r.site])).toEqual([
      ["b", 1],
      [OTHER, 0],
    ]);
  });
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
