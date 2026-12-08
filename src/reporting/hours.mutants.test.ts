// Tests that kill the surviving mutants of hours.ts (issue 175). Equivalent survivors, by line:
// 27:62, 28:64 `() => 0` as `() => undefined`: every read of a cell falls back with `?? 0` or a falsy test.
// 28:48 `{ length: 24 }` as `{}` for the counts: a cell with no count reads as 0 through `?.` and `?? 0`.
// 78:57 `x[0] - y[0]` as `+` in the window order: a positive result for ties keeps the insertion
//    order, which already runs from the earliest hour.
// 32:31 `hour >= 0` made true: a key whose date parses and whose hour reads negative does not exist.
// 34:38, 35:40, 38:25, 38:48 `?.` made `.`: the weekday index is always 0 to 6.
// 44:7 `value <= 0` as `value < 0`: a value of 0 is step 0 by the formula too.
// 75:22 `from <= 24`: a window starting at 24 has no end below 24, so no window is added.
// 83:15 `{ day: 0, hour: 0 }` as `{}`: the loop always replaces it, any cell is above -1.
// 102:46, 113:63 `?? ""` text: a weekday index of a stretch or a cell is always 0 to 6.
import { describe, expect, test } from "bun:test";
import { busiest, busiestText, type Grid, hoursGrid, stepOf, WEEKDAYS } from "./hours";

function grid(cells: readonly [number, number, number][]): Grid {
  const g = WEEKDAYS.map(() => Array.from({ length: 24 }, () => 0));
  for (const [d, h, v] of cells) (g[d] as number[])[h] = v;
  return g;
}

describe("the hours grid, mutants", () => {
  test("R119: with no rows the grid is seven weekdays of 24 zero hours", () => {
    const g = hoursGrid([]);
    expect(g.length).toBe(7);
    for (const day of g) {
      expect(day.length).toBe(24);
      expect(day.every((v) => v === 0)).toBe(true);
    }
  });

  test("R119: a key that is no date, or whose hour is out of range, is left out", () => {
    const g = hoursGrid([
      { key: "garbage", visits: 5 },
      { key: "2024-13-15T09", visits: 5 },
      { key: "2024-01-15T24", visits: 5 },
    ]);
    expect(g.length).toBe(7);
    expect(g.every((day) => day.length === 24 && day.every((v) => v === 0))).toBe(true);
  });

  test("R119: hour 00 and hour 23 are cells like any other", () => {
    const g = hoursGrid([
      { key: "2024-01-15T00", visits: 3 },
      { key: "2024-01-15T23", visits: 7 },
    ]);
    expect(g[0]?.[0]).toBe(3);
    expect(g[0]?.[23]).toBe(7);
  });

  test("R119: a negative value is step 0", () => {
    expect(stepOf(-1, 10)).toBe(0);
    expect(stepOf(5, 0)).toBe(0);
  });
});

describe("the busiest stretch, mutants", () => {
  test("R164: a stretch that runs to the last hour ends at 23", () => {
    const g = grid(
      [0, 1, 2].flatMap((d) => [21, 22, 23].map((h) => [d, h, 50] as [number, number, number])),
    );
    expect(busiest(g)).toEqual({ kind: "stretch", days: [0, 1, 2], from: 21, to: 23 });
  });

  test("R164: of two stretches of the same length the earlier one wins", () => {
    const g = grid(
      [0, 1, 2].flatMap((d) =>
        [2, 3, 4, 10, 11, 12].map((h) => [d, h, 50] as [number, number, number]),
      ),
    );
    expect(busiest(g)).toEqual({ kind: "stretch", days: [0, 1, 2], from: 2, to: 4 });
  });

  test("R164: with no stretch, a cell of under one visit on average is still the busiest hour", () => {
    expect(busiest(grid([[2, 5, 0.5]]))).toEqual({ kind: "hour", day: 2, hour: 5 });
  });

  test("R164: the weekdays of a stretch are worded by their shape", () => {
    const text = (days: number[]) => busiestText({ kind: "stretch", days, from: 9, to: 11 });
    expect(text([0, 1, 2])).toBe("Mon to Wed, 09:00 to 11:00");
    expect(text([0, 1, 2, 3, 4])).toBe("weekdays, 09:00 to 11:00");
    expect(text([1, 2, 3, 4, 5])).toBe("Tue to Sat, 09:00 to 11:00");
    expect(text([0, 2, 3, 4, 5])).toBe("Mon, Wed, Thu, Fri and Sat, 09:00 to 11:00");
    expect(text([0, 1, 2, 3, 4, 5, 6])).toBe("every day, 09:00 to 11:00");
    expect(text([0, 2, 4])).toBe("Mon, Wed and Fri, 09:00 to 11:00");
  });
});
