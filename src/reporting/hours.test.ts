import { describe, expect, test } from "bun:test";
import {
  busiest,
  busiestText,
  type Grid,
  hoursGrid,
  median,
  stepOf,
  WEEKDAYS,
  WEEKDAYS_SHORT,
} from "./hours";

/** A grid of zeros with `cells` set: [weekday (Mon = 0), hour, visits]. */
function grid(cells: readonly [number, number, number][]): Grid {
  const g = WEEKDAYS.map(() => Array.from({ length: 24 }, () => 0));
  for (const [d, h, v] of cells) (g[d] as number[])[h] = v;
  return g;
}

describe("the hours grid", () => {
  test("R276: each cell is the median of the stored hours on its weekday (Monday first) and UTC hour", () => {
    const g = hoursGrid([
      { key: "2024-01-15T09", visits: 4 }, // a Monday
      { key: "2024-01-22T09", visits: 6 }, // the next Monday
      { key: "2024-01-29T09", visits: 100 }, // a third Monday, a spike
      { key: "2024-01-21T23", visits: 1 }, // a Sunday
    ]);
    expect(g[0]?.[9]).toBe(6);
    expect(g[6]?.[23]).toBe(1);
    expect(g.flat().reduce((a, b) => a + b, 0)).toBe(7);
  });

  test("R276: one day gives its own figure and two days give the mean of the two", () => {
    const g = hoursGrid([
      { key: "2024-01-15T09", visits: 4 }, // the only Monday
      { key: "2024-01-16T09", visits: 4 }, // two Tuesdays
      { key: "2024-01-23T09", visits: 9 },
    ]);
    expect(g[0]?.[9]).toBe(4);
    expect(g[1]?.[9]).toBe(6.5);
  });

  test("R276: a day with no stored hour adds no value, and a cell with none is 0", () => {
    const g = hoursGrid([
      { key: "2024-01-15T09", visits: 10 }, // Monday 09: stored
      { key: "2024-01-22T10", visits: 8 }, // the next Monday has only hour 10 stored
      { key: "2024-01-29T09", visits: 20 },
    ]);
    // The middle Monday has no 09:00 row: the median is over the two days that have one.
    expect(g[0]?.[9]).toBe(15);
    expect(g[0]?.[10]).toBe(8);
    expect(g[0]?.[11]).toBe(0);
    expect(median([])).toBe(0);
    expect(median([3, 1, 2])).toBe(2);
  });

  test("R276: the weekday names have a two-letter form for a phone", () => {
    expect(WEEKDAYS_SHORT).toEqual(["Mo", "Tu", "We", "Th", "Fr", "Sa", "Su"]);
  });

  test("R276: a weekday that occurs more often in the range does not weigh more", () => {
    // Five Mondays and four Tuesdays of the same 10 visits at 09:00.
    const rows = [
      ...[1, 8, 15, 22, 29].map((d) => ({
        key: `2024-01-${String(d).padStart(2, "0")}T09`,
        visits: 10,
      })),
      ...[2, 9, 16, 23].map((d) => ({
        key: `2024-01-${String(d).padStart(2, "0")}T09`,
        visits: 10,
      })),
    ];
    const g = hoursGrid(rows);
    expect(g[0]?.[9]).toBe(10);
    expect(g[1]?.[9]).toBe(10);
  });

  test("R276: five steps, the lowest for no visits and the top one from four fifths of the largest cell", () => {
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

  test("R164: the same pattern on every weekday names the weekdays, whatever the count of each in the range", () => {
    // 30 days from a Monday: Monday and Tuesday occur five times, the others four.
    const rows: { key: string; visits: number }[] = [];
    for (let day = 0; day < 30; day++) {
      const date = new Date(Date.UTC(2024, 0, 1 + day));
      const weekend = [0, 6].includes(date.getUTCDay());
      for (let hour = 0; hour < 24; hour++) {
        const busy = !weekend && hour >= 9 && hour <= 16;
        rows.push({
          key: `${date.toISOString().slice(0, 10)}T${String(hour).padStart(2, "0")}`,
          visits: busy ? 100 : 5,
        });
      }
    }
    const found = busiest(hoursGrid(rows));
    expect(found && busiestText(found)).toBe("weekdays, 09:00 to 16:00");
  });

  test("R164: a window inside a longer run is found when the run itself is not covered on 3 weekdays", () => {
    const span = (d: number, from: number, to: number) =>
      Array.from(
        { length: to - from + 1 },
        (_, i) => [d, from + i, 50] as [number, number, number],
      );
    const g = grid([
      ...span(0, 0, 5),
      ...span(1, 0, 5),
      ...span(2, 0, 8),
      ...span(3, 3, 8),
      ...span(4, 3, 8),
    ]);
    const found = busiest(g);
    // The longest windows (6 hours) that 3 weekdays cover; the earliest is 00:00 to 05:00 on Mon to Wed.
    expect(found).toEqual({ kind: "stretch", days: [0, 1, 2], from: 0, to: 5 });
    // Without the longer ones, the stretch shared by all five weekdays is 03:00 to 05:00.
    const short = busiest(
      grid([
        ...span(0, 3, 5),
        ...span(1, 3, 5),
        ...span(2, 3, 8),
        ...span(3, 3, 5),
        ...span(4, 3, 5),
      ]),
    );
    expect(short).toEqual({ kind: "stretch", days: [0, 1, 2, 3, 4], from: 3, to: 5 });
  });

  test("R164: a grid with no visits names nothing", () => {
    expect(busiest(grid([]))).toBeNull();
  });
});
