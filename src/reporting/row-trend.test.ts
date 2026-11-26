import { describe, expect, test } from "bun:test";
import { CSS } from "./assets";
import { renderRowTrend, TREND_H, WEEKLY_AFTER } from "./row-trend";
import type { Point } from "./series";

function day(i: number, value: number | null): Point {
  const date = new Date(Date.UTC(2024, 0, 1 + i)).toISOString().slice(0, 10);
  return { key: date, label: "", value, estimate: false, partial: false, pending: false };
}

const days = (values: readonly (number | null)[]): Point[] => values.map((v, i) => day(i, v));
const draw = (values: readonly (number | null)[]): string =>
  renderRowTrend({ title: "Visits per day for example.com", days: days(values) }).toString();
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

  test("R168: past 90 days a bar is a week", () => {
    expect(all(draw(Array.from({ length: WEEKLY_AFTER }, () => 1)))).toHaveLength(WEEKLY_AFTER);
    const long = Array.from({ length: 91 }, () => 1);
    const markup = draw(long);
    // 91 days make 13 weeks.
    expect(all(markup)).toHaveLength(13);
    expect(Math.max(...all(markup).map((b) => b[2]))).toBe(TREND_H);
    // A week with no figure leaves its gap: 14 weeks, 13 bars.
    const gap = draw([
      ...Array.from({ length: 7 }, () => null),
      ...Array.from({ length: 91 }, () => 2),
    ]);
    expect(all(gap)).toHaveLength(13);
  });
});

describe("row trend width", () => {
  test("R169: below 700 px a row shows no trend", () => {
    const small = CSS.slice(CSS.indexOf("@media (max-width: 699px) {"));
    const block = small.slice(0, small.indexOf("\n}\n"));
    expect(block).toContain("svg.row-trend { display: none; }");
    // The same markup at every width; from 700 px the base rule shows it.
    expect(draw([1, 2])).toBe(draw([1, 2]));
    expect(CSS.slice(0, CSS.indexOf("@media (max-width: 699px) {"))).not.toContain(
      "svg.row-trend { display: none",
    );
    expect(CSS).toContain("svg.row-trend { display: block; width: 96px; height: 20px; }");
    // No other rule hides or shows it.
    expect(CSS.match(/svg\.row-trend \{ display/g)).toHaveLength(2);
    expect(draw([1, 2])).not.toContain("<script");
  });
});
