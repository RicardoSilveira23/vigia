import { describe, expect, test } from "bun:test";
import { CSS } from "./assets";
import { renderRowTrend, TREND_H, type TrendUnit, trendUnit } from "./row-trend";
import { scaleTop } from "./scale";
import type { Point } from "./series";

function day(i: number, value: number | null): Point {
  const date = new Date(Date.UTC(2024, 0, 1 + i)).toISOString().slice(0, 10);
  return { key: date, label: "", value, estimate: false, partial: false, pending: false };
}

const days = (values: readonly (number | null)[]): Point[] => values.map((v, i) => day(i, v));
const draw = (values: readonly (number | null)[], unit: TrendUnit = "day"): string =>
  renderRowTrend({
    title: "Visits per day for example.com",
    points: days(values),
    unit,
  }).toString();
const path = (markup: string, cls: string): string =>
  new RegExp(`<path class="${cls}" d="([^"]*)"`).exec(markup)?.[1] ?? "";
/** The bars of a path: [x, y, height]. */
const bars = (d: string): [number, number, number][] =>
  [...d.matchAll(/M([\d.]+) ([\d.]+)h[\d.]+v([\d.]+)h/g)].map((m) => [
    Number(m[1]),
    Number(m[2]),
    Number(m[3]),
  ]);
const all = (markup: string) => [...bars(path(markup, "bars")), ...bars(path(markup, "last"))];

describe("row trend", () => {
  test("R168: a row trend draws one bar per day on its own scale, the last in the accent", () => {
    const markup = draw([2, 4, 8, 6, 1, 3, 5]);
    expect(markup).toContain('width="96" height="20"');
    expect(markup).toContain('<svg class="row-trend" role="img"');
    expect(markup.match(/<path /g)).toHaveLength(2);
    // One bar per day: six in the bar colour, the last one in its own path.
    expect(bars(path(markup, "bars"))).toHaveLength(6);
    expect(bars(path(markup, "last"))).toHaveLength(1);
    expect(all(markup)).toHaveLength(7);
    // The tallest bar spans the full height; the others scale from zero.
    const heights = all(markup).map((b) => b[2]);
    expect(Math.max(...heights)).toBe(TREND_H);
    expect(heights[0]).toBe(5);
    expect(all(markup).every(([, y, h]) => y + h === TREND_H)).toBe(true);
    // Another row has its own scale.
    expect(Math.max(...all(draw([20, 40])).map((b) => b[2]))).toBe(TREND_H);
    // The last bar draws in the accent, the rest in the bar token.
    expect(CSS).toContain(".row-trend .bars { fill: var(--bar); }");
    expect(CSS).toContain(".row-trend .last { fill: var(--accent); }");
  });

  test("R256: the svg names the count at its top, the scale top of its peak, and its tallest bar is that share of the box", () => {
    for (const values of [
      [2, 4, 8, 6, 1, 3, 5],
      [130, 20, 5],
      [1, 1, 1],
      [3_000_000, 40],
    ]) {
      const markup = draw(values);
      const top = Number(/ data-top="([\d.]+)"/.exec(markup)?.[1]);
      expect(top).toBe(scaleTop(values, { whole: true }));
      const tallest = Math.max(...all(markup).map((b) => b[2]));
      expect(tallest).toBeCloseTo((Math.max(...values) / top) * TREND_H, 1);
    }
  });

  test("R168: a day with no figure or not listed leaves a gap and no bar", () => {
    const markup = draw([5, null, 5, 0, 5]);
    // Three bars: the null day and the zero day draw nothing, and the gap keeps its slot.
    const xs = all(markup).map((b) => b[0]);
    expect(xs).toHaveLength(3);
    expect((xs[1] ?? 0) - (xs[0] ?? 0)).toBeCloseTo(2 * (96 / 5), 1);
    expect(markup).not.toContain("NaN");
  });

  test("R168: nothing to draw gives empty paths and no NaN", () => {
    for (const values of [[], [null, null], [0, 0]]) {
      const markup = draw(values);
      expect(all(markup)).toHaveLength(0);
      expect(markup).not.toContain("NaN");
    }
  });

  test("R168: a weekly bar is the average per day of its days, the last the latest seven days", () => {
    // 365 days at one figure: 53 bars, all the same height, the last included.
    const year = all(
      draw(
        Array.from({ length: 365 }, () => 10),
        "week",
      ),
    );
    expect(year).toHaveLength(53);
    expect(new Set(year.map(([, , h]) => h)).size).toBe(1);
    // A week with two days missing is as tall as a full week at the same figure.
    const values = Array.from({ length: 98 }, () => 10 as number | null);
    values[50] = null;
    values[51] = null;
    const gap = all(draw(values, "week"));
    expect(gap).toHaveLength(14);
    expect(new Set(gap.map(([, , h]) => h)).size).toBe(1);
    // A week with no figure at all is a gap.
    const none = Array.from({ length: 98 }, (_, i) => (i >= 42 && i < 49 ? null : 10));
    expect(all(draw(none, "week"))).toHaveLength(13);
  });

  test("R242: a row of small counts sits on a whole-step axis, not stretched to the full height", () => {
    // A page seen once a day: the axis top is 4, so each bar is a quarter of the box.
    expect(all(draw([1, 1, 1, 1, 1])).map(([, , h]) => h)).toEqual([5, 5, 5, 5, 5]);
    expect(all(draw([1, 2, 1])).map(([, , h]) => h)).toEqual([5, 10, 5]);
    // A busy row keeps its peak near the top (1,020 on an axis of 1,200).
    expect(Math.max(...all(draw([500, 1020])).map(([, , h]) => h))).toBe(17);
  });

  test("R168: the unit is an hour for one day, a week past 90 days, else a day", () => {
    const at = (days: number) => ({
      start: new Date(0),
      end: new Date(days * 86_400_000),
    });
    expect(trendUnit(at(1))).toBe("hour");
    expect(trendUnit(at(7))).toBe("day");
    expect(trendUnit(at(90))).toBe("day");
    expect(trendUnit(at(91))).toBe("week");
    expect(
      all(
        draw(
          Array.from({ length: 24 }, (_, i) => i + 1),
          "hour",
        ),
      ),
    ).toHaveLength(24);
  });
});

describe("row trend width", () => {
  test("R169: below 700 px a row shows no trend", () => {
    const small = CSS.slice(CSS.indexOf("@media (max-width: 699px) {"));
    const block = small.slice(0, small.indexOf("\n}\n"));
    expect(block).toContain("svg.row-trend { display: none; }");
    // The row keeps its state shape, name, figure and change (R169, as amended): no rule hides them.
    expect(block).not.toContain(".c-status");
    expect(block).not.toMatch(/.state[^{]*{ display: none/);
    expect(CSS.slice(0, CSS.indexOf("@media (max-width: 699px) {"))).toContain(
      ".site-row, .change-row, .top-row, .page-row, .hl-row { display: grid; grid-template-columns: subgrid;",
    );
    // From 700 px the base rule shows it.
    expect(CSS.slice(0, CSS.indexOf("@media (max-width: 699px) {"))).not.toContain(
      "svg.row-trend { display: none",
    );
    expect(CSS).toContain("svg.row-trend { display: block; width: 96px; height: 20px; }");
    // No other rule hides or shows it.
    expect(CSS.match(/svg\.row-trend \{ display/g)).toHaveLength(2);
    expect(draw([1, 2])).not.toContain("<script");
  });
});
