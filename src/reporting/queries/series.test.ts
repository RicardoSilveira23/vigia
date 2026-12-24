import { describe, expect, test } from "bun:test";
import { prng } from "../../ingest/rules/test-gen";
import type { DayFigures } from "../../store";
import { addDays, RANGE_LENGTHS, rangeAt } from "../dates";
import {
  capRows,
  DIRECT,
  mostNewVisits,
  NO_NAME,
  namedRows,
  OTHER,
  type Row,
  sortRows,
} from "./lists";
import { bars, busiest, series, sumCompared, sumDays, totals } from "./series";

const TODAY = "2026-03-15";

function day(d: string, visits: number, pageViews = visits * 2): DayFigures {
  return { day: d, visits, pageViews };
}

describe("bars", () => {
  test("R43: days before the first counted day are not counted, never 0", () => {
    const range = rangeAt("7d", TODAY);
    const list = bars(range, [day("2026-03-13", 4)], "2026-03-12");
    expect(list.map((b) => b.visits)).toEqual([null, null, null, 0, 4, 0, 0]);
    expect(list.map((b) => b.pageViews)).toEqual([null, null, null, 0, 8, 0, 0]);
    expect(bars(range, [], null).every((b) => b.visits === null)).toBe(true);
    expect(bars(range, [], "2026-03-16").every((b) => b.visits === null)).toBe(true);
  });

  test("R43: figures of a day before the first counted day are left out", () => {
    const range = rangeAt("7d", TODAY);
    const days = [day("2026-03-10", 9), day("2026-03-14", 1)];
    expect(bars(range, days, "2026-03-12").map((b) => b.visits)).toEqual([
      null,
      null,
      null,
      0,
      0,
      1,
      0,
    ]);
    expect(totals(range, days, "2026-03-12").visits).toBe(1);
  });

  test("R41: 12 months add the days of each calendar month", () => {
    const range = rangeAt("12m", TODAY);
    const list = bars(
      range,
      [day("2026-02-01", 1), day("2026-02-28", 2), day("2026-03-15", 5), day("2025-04-30", 3)],
      "2025-04-30",
    );
    expect(list[0]).toMatchObject({ key: "2025-04", visits: 3 });
    expect(list[10]).toMatchObject({ key: "2026-02", visits: 3, pageViews: 6 });
    expect(list[11]).toMatchObject({ key: "2026-03", visits: 5, soFar: true });
    // A month whose last day is before the first counted day is not counted.
    expect(bars(range, [], "2025-05-01")[0]?.visits).toBeNull();
    expect(bars(range, [], "2025-05-01")[1]?.visits).toBe(0);
  });

  test("R59: only the running day or month is so far", () => {
    for (const length of RANGE_LENGTHS) {
      const now = bars(rangeAt(length, TODAY), [], "2020-01-01");
      expect(now.filter((b) => b.soFar)).toHaveLength(1);
      expect(now.at(-1)?.soFar).toBe(true);
      expect(bars(rangeAt(length, TODAY, 1), [], "2020-01-01").some((b) => b.soFar)).toBe(false);
    }
  });

  test("R58: the busiest bar has the most visits, the earliest on a tie", () => {
    const range = rangeAt("7d", TODAY);
    const days = [day("2026-03-10", 5), day("2026-03-12", 5), day("2026-03-14", 2)];
    expect(busiest(bars(range, days, "2026-03-01"))).toBe("2026-03-10");
    const later = [day("2026-03-10", 5), day("2026-03-12", 6)];
    expect(busiest(bars(range, later, "2026-03-01"))).toBe("2026-03-12");
    expect(busiest(bars(range, [], "2026-03-01"))).toBeNull();
    expect(busiest(bars(range, [], null))).toBeNull();
  });

  test("I5: bars add up to the range's totals (property)", () => {
    const next = prng(5);
    for (let run = 0; run < 300; run += 1) {
      const length = RANGE_LENGTHS[Math.floor(next() * 3)] ?? "7d";
      const range = rangeAt(length, TODAY, Math.floor(next() * 3));
      const first = addDays(range.from, Math.floor(next() * 400) - 200);
      const days: DayFigures[] = [];
      for (let d = addDays(range.from, -40); d <= addDays(range.to, 40); d = addDays(d, 1)) {
        if (next() < 0.6) days.push(day(d, Math.floor(next() * 50), Math.floor(next() * 120)));
      }
      const list = bars(range, days, first);
      const sum = totals(range, days, first);
      const counted = list.filter((b) => b.visits !== null);
      if (counted.length === 0) {
        expect(sum.visits).toBeNull();
      } else {
        expect(counted.reduce((s, b) => s + (b.visits ?? 0), 0)).toBe(sum.visits as number);
        expect(counted.reduce((s, b) => s + (b.pageViews ?? 0), 0)).toBe(sum.pageViews as number);
      }
    }
  });
});

describe("series", () => {
  test("R403b: the change and the visits beside it come from the compared spans", () => {
    const range = rangeAt("7d", TODAY);
    const days = [day("2026-03-10", 10), day("2026-03-15", 4)];
    const compared = {
      now: { visits: 12, pageViews: 21 },
      before: { visits: 10, pageViews: 30 },
    };
    expect(series(range, days, "2026-03-01", compared)).toMatchObject({
      visits: 14,
      pageViews: 28,
      comparedVisits: 12,
      previousVisits: 10,
      visitsChange: 20,
      pageViewsChange: -30,
    });
  });

  test("R42, R404: no change without compared spans, or against 0", () => {
    const range = rangeAt("7d", TODAY);
    const none = { visitsChange: null, pageViewsChange: null };
    expect(series(range, [day("2026-03-10", 10)], "2026-03-01", null)).toMatchObject({
      visits: 10,
      comparedVisits: null,
      previousVisits: null,
      ...none,
    });
    const compared = { now: { visits: 1, pageViews: 1 }, before: { visits: 0, pageViews: 0 } };
    expect(series(range, [], "2026-03-01", compared)).toMatchObject({
      comparedVisits: 1,
      previousVisits: 0,
      ...none,
    });
    const uncounted = series(rangeAt("7d", TODAY, 2), [], "2026-03-14", null);
    expect(uncounted).toMatchObject({ visits: null, pageViews: null, busiest: null, ...none });
  });

  test("R405: Home compares the sites that have spans, and none when no site has", () => {
    const one = { now: { visits: 1, pageViews: 2 }, before: { visits: 3, pageViews: 4 } };
    const two = { now: { visits: 10, pageViews: 20 }, before: { visits: 30, pageViews: 40 } };
    expect(sumCompared([one, null, two])).toEqual({
      now: { visits: 11, pageViews: 22 },
      before: { visits: 33, pageViews: 44 },
    });
    expect(sumCompared([null, null])).toBeNull();
    expect(sumCompared([])).toBeNull();
  });

  test("I5: Home's total adds the sites day by day", () => {
    const one = [day("2026-03-01", 1)];
    const two = [day("2026-03-01", 2), day("2026-02-28", 3)];
    expect(sumDays([one, two])).toEqual([
      day("2026-02-28", 3),
      { day: "2026-03-01", visits: 3, pageViews: 6 },
    ]);
  });
});

describe("lists", () => {
  test("R44, R64: a list past its limit folds the rest into one Other, last", () => {
    const row = (name: string, visits: number) => ({ name, visits, pageViews: visits + 1 });
    const rows = [row("/a", 9), row("/b", 8), row(OTHER, 7), row("/c", 3), row("/d", 2)];
    expect(capRows(rows, 5)).toEqual({ rows, folded: false });
    expect(capRows(rows, 3)).toEqual({
      rows: [row("/a", 9), row("/b", 8), { name: OTHER, visits: 12, pageViews: 15 }],
      folded: true,
    });
  });

  test("R44: lists sort by visits, then name, with Other last", () => {
    const rows = [
      { name: "b", visits: 3, pageViews: 9 },
      { name: OTHER, visits: 99, pageViews: 99 },
      { name: "a", visits: 3, pageViews: 1 },
      { name: "c", visits: 7, pageViews: 7 },
      { name: "d", visits: 1, pageViews: 1 },
    ];
    expect(sortRows(rows).map((r) => r.name)).toEqual(["c", "a", "b", "d", OTHER]);
    expect(rows[0]?.name).toBe("b");
  });

  test("R44: no referrer is listed as Direct; no campaign is left out", () => {
    const rows = [
      { name: NO_NAME, visits: 5, pageViews: 6 },
      { name: "news.example.com", visits: 2, pageViews: 2 },
    ];
    expect(namedRows("referrer", rows)).toEqual([
      { name: "news.example.com", visits: 2, pageViews: 2 },
      { name: DIRECT, visits: 5, pageViews: 6 },
    ]);
    expect(namedRows("campaign", rows).map((r) => r.name)).toEqual(["news.example.com"]);
    expect(namedRows("browser", rows)).toEqual(rows);
  });

  test("R57: most new visits is the largest rise; none when nothing rose", () => {
    const before = new Map([
      ["/a", 10],
      ["/b", 1],
    ]);
    const now = new Map([
      ["/a", 15],
      ["/b", 8],
      ["/c", 6],
    ]);
    expect(mostNewVisits(now, before)).toBe("/b");
    expect(
      mostNewVisits(
        new Map([
          ["/a", 9],
          ["/b", 1],
        ]),
        before,
      ),
    ).toBeNull();
    expect(
      mostNewVisits(
        new Map([
          ["/z", 4],
          ["/y", 4],
        ]),
        new Map(),
      ),
    ).toBe("/y");
    expect(
      mostNewVisits(
        new Map([
          [OTHER, 50],
          ["/a", 11],
        ]),
        before,
      ),
    ).toBe("/a");
    expect(mostNewVisits(new Map(), before)).toBeNull();
  });
});

function shuffled<T>(list: readonly T[], next: () => number): T[] {
  const out = [...list];
  for (let i = out.length - 1; i > 0; i -= 1) {
    const j = Math.floor(next() * (i + 1));
    [out[i], out[j]] = [out[j] as T, out[i] as T];
  }
  return out;
}

describe("order of the input", () => {
  test("R41: bars are the same whatever the order of the days (property)", () => {
    const next = prng(41);
    for (let run = 0; run < 100; run += 1) {
      const length = RANGE_LENGTHS[Math.floor(next() * 3)] ?? "7d";
      const range = rangeAt(length, TODAY);
      const days: DayFigures[] = [];
      for (let d = addDays(range.from, -5); d <= range.to; d = addDays(d, 1)) {
        if (next() < 0.8) days.push(day(d, 1 + Math.floor(next() * 50)));
      }
      const expected = bars(range, days, "2020-01-01");
      expect(bars(range, shuffled(days, next), "2020-01-01")).toEqual(expected);
      expect(bars(range, [...days].reverse(), "2020-01-01")).toEqual(expected);
    }
  });

  test("I5: Home's total lists days oldest first whatever the order of the sites' days (property)", () => {
    const next = prng(55);
    for (let run = 0; run < 100; run += 1) {
      const lists = Array.from({ length: 3 }, () =>
        shuffled(
          Array.from({ length: 12 }, (_, i) => day(addDays(TODAY, -i), 1)).filter(
            () => next() < 0.7,
          ),
          next,
        ),
      );
      const total = sumDays(lists);
      const keys = total.map((d) => d.day);
      expect(keys).toEqual([...keys].sort());
      expect(new Set(keys).size).toBe(keys.length);
      const all = lists.flat();
      expect(total.reduce((s, d) => s + d.visits, 0)).toBe(all.length);
    }
  });
});

describe("list edges", () => {
  const row = (name: string, visits: number) => ({ name, visits, pageViews: visits + 1 });

  test("R44: the folded row is named Other and the no-referrer row Direct", () => {
    expect(capRows([row("/a", 3), row("/b", 2), row("/c", 1)], 2).rows.at(-1)?.name).toBe("Other");
    expect(namedRows("referrer", [row(NO_NAME, 1)])).toEqual([
      { name: "Direct", visits: 1, pageViews: 2 },
    ]);
  });

  test("R44: no Direct row when every visit had a referrer", () => {
    const rows = [row("a.example.com", 3), row("b.example.com", 1)];
    expect(namedRows("referrer", rows)).toEqual(rows);
    expect(namedRows("referrer", [])).toEqual([]);
  });

  test("R44: a row already named Direct joins the no-referrer row", () => {
    expect(namedRows("referrer", [row(NO_NAME, 5), row(DIRECT, 2), row("x.example", 1)])).toEqual([
      row("x.example", 1),
      { name: DIRECT, visits: 7, pageViews: 9 },
    ]);
  });

  test("R44: Other among the first rows is folded, never kept as a row", () => {
    expect(capRows([row("/a", 9), row(OTHER, 8), row("/b", 7), row("/c", 1)], 3)).toEqual({
      rows: [row("/a", 9), row("/b", 7), { name: OTHER, visits: 9, pageViews: 11 }],
      folded: true,
    });
  });

  test("R44: the order is the same whatever the order of the rows (property)", () => {
    const next = prng(44);
    const names = ["/a", "/b", "/c", "/d", "/e", "/f", OTHER];
    for (let run = 0; run < 200; run += 1) {
      const rows = names.map((name) => row(name, Math.floor(next() * 3)));
      const expected = sortRows(rows);
      expect(sortRows(shuffled(rows, next))).toEqual(expected);
      expect(expected.at(-1)?.name).toBe(OTHER);
      for (let i = 1; i < expected.length - 1; i += 1) {
        const [a, b] = [expected[i - 1], expected[i]] as [Row, Row];
        expect(a.visits > b.visits || (a.visits === b.visits && a.name < b.name)).toBe(true);
      }
    }
  });

  test("R57: a smaller rise never wins, and a tie goes to the first name in either order", () => {
    expect(
      mostNewVisits(
        new Map([
          ["/b", 10],
          ["/a", 3],
        ]),
        new Map(),
      ),
    ).toBe("/b");
    const tie = (order: [string, number][]) => mostNewVisits(new Map(order), new Map());
    expect(
      tie([
        ["/a", 4],
        ["/b", 4],
      ]),
    ).toBe("/a");
    expect(
      tie([
        ["/b", 4],
        ["/a", 4],
      ]),
    ).toBe("/a");
  });
});
