import { describe, expect, test } from "bun:test";
import { busiest, busiestText, type Grid, hoursGrid, stepOf, WEEKDAYS } from "./hours";

/** A grid of zeros with `cells` set: [weekday (Mon = 0), hour, visits]. */
function grid(cells: readonly [number, number, number][]): Grid {
  const g = WEEKDAYS.map(() => Array.from({ length: 24 }, () => 0));
  for (const [d, h, v] of cells) (g[d] as number[])[h] = v;
  return g;
}

describe("the hours grid", () => {
  test("R119: each stored hour adds to its weekday (Monday first) and UTC hour", () => {
    const g = hoursGrid([
      { key: "2024-01-15T09", visits: 4 }, // a Monday
      { key: "2024-01-22T09", visits: 6 }, // the next Monday
      { key: "2024-01-21T23", visits: 1 }, // a Sunday
    ]);
    expect(g[0]?.[9]).toBe(10);
    expect(g[6]?.[23]).toBe(1);
    expect(g.flat().reduce((a, b) => a + b, 0)).toBe(11);
  });

  test("R119: five steps, the lowest for no visits and the top one from four fifths of the largest cell", () => {
    expect([0, 1, 19, 20, 39, 40, 59, 60, 79, 80, 100].map((v) => stepOf(v, 100))).toEqual([
      0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4,
    ]);
    expect(stepOf(5, 0)).toBe(0);
  });
});

describe("the busiest stretch", () => {
  test("R164: 3 or more adjacent hours in the top step on 3 or more weekdays name the weekdays and the hours", () => {
    const weekdays = [0, 1, 2, 3, 4].flatMap((d) =>
      [8, 9, 10, 11].map((h) => [d, h, 100] as [number, number, number]),
    );
    const found = busiest(grid([...weekdays, [5, 3, 10]]));
    expect(found).toEqual({ kind: "stretch", days: [0, 1, 2, 3, 4], from: 8, to: 11 });
    expect(found && busiestText(found)).toBe("weekdays, 08:00 to 11:00");
  });

  test("R164: the weekdays are named as a range or a list when they are not Monday to Friday", () => {
    const on = (days: number[]) =>
      busiest(
        grid(days.flatMap((d) => [20, 21, 22].map((h) => [d, h, 50] as [number, number, number]))),
      );
    expect(busiestText(on([1, 2, 3]) ?? { kind: "hour", day: 0, hour: 0 })).toBe(
      "Tue to Thu, 20:00 to 22:00",
    );
    expect(busiestText(on([0, 2, 4]) ?? { kind: "hour", day: 0, hour: 0 })).toBe(
      "Mon, Wed and Fri, 20:00 to 22:00",
    );
    expect(busiestText(on([0, 1, 2, 3, 4, 5, 6]) ?? { kind: "hour", day: 0, hour: 0 })).toBe(
      "every day, 20:00 to 22:00",
    );
  });

  test("R164: two weekdays, or runs of two hours, name the single busiest hour instead", () => {
    const twoDays = grid(
      [0, 1].flatMap((d) => [8, 9, 10].map((h) => [d, h, 50] as [number, number, number])),
    );
    expect(busiest(twoDays)).toEqual({ kind: "hour", day: 0, hour: 8 });
    const twoHours = grid(
      [0, 1, 2, 3].flatMap((d) => [8, 9].map((h) => [d, h, 50] as [number, number, number])),
    );
    expect(busiest(twoHours)).toEqual({ kind: "hour", day: 0, hour: 8 });
    const one = grid([
      [1, 9, 7],
      [3, 4, 9],
    ]);
    const found = busiest(one);
    expect(found && busiestText(found)).toBe("Thu, 04:00");
  });

  test("R164: the weekdays on the same hours but not adjacent hours in one day do not make a stretch", () => {
    const split = grid(
      [0, 1, 2].flatMap((d) => [8, 10, 12].map((h) => [d, h, 50] as [number, number, number])),
    );
    expect(busiest(split)?.kind).toBe("hour");
  });

  test("R164: a grid with no visits names nothing", () => {
    expect(busiest(grid([]))).toBeNull();
  });
});
