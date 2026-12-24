import { describe, expect, test } from "bun:test";
import {
  capRows,
  DIRECT,
  isSource,
  mostNewVisits,
  NO_NAME,
  namedRows,
  OTHER,
  sortRows,
} from "./lists";

const row = (name: string, visits: number, pageViews = visits) => ({ name, visits, pageViews });
const names = (rows: readonly { name: string }[]) => rows.map((r) => r.name);

test("R21, R44: the names are those ingest stores and the lists show", () => {
  expect([OTHER, NO_NAME, DIRECT]).toEqual(["Other", "", "Direct"]);
});

describe("namedRows", () => {
  test("R44: no referrer becomes Direct, added to a row already named so", () => {
    expect(
      namedRows("referrer", [row(NO_NAME, 2, 5), row("Google", 4), row(DIRECT, 1, 3)]),
    ).toEqual([row("Google", 4), row(DIRECT, 3, 8)]);
  });

  test("R44: referrers without a direct visit get no Direct row", () => {
    expect(namedRows("referrer", [row("Google", 4)])).toEqual([row("Google", 4)]);
    expect(namedRows("referrer", [])).toEqual([]);
  });

  test("R44: no campaign is left out, and other lists pass unchanged", () => {
    const rows = [row(NO_NAME, 2), row("launch", 1)];
    expect(namedRows("campaign", rows)).toEqual([row("launch", 1)]);
    expect(namedRows("country", rows)).toEqual(rows);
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
});
