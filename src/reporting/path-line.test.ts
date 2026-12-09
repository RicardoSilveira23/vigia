import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { renderMeasureChart } from "./chart";
import { linePaths } from "./line-drawing";
import { renderPathView } from "./path-view";
import { resolveRange } from "./range";
import { seedBreakdown } from "./seed";
import type { Point } from "./series";
import { type Fixture, fixture } from "./test-support";

const SITE = "example.com";
const NOW = new Date("2024-01-15T12:00:00Z");
const BEFORE = new Date("2023-11-17T00:00:00Z");
const START = new Date("2023-12-17T00:00:00Z");
const DUE = new Date("2024-01-14T00:00:00Z");
const day = (s: string) => new Date(`${s}T00:00:00Z`);

let fx: Fixture;
beforeEach(() => {
  fx = fixture();
});
afterEach(() => fx.close());

function seed(from: Date, to: Date, value: string, perDay: number) {
  seedBreakdown(fx.store, { site: SITE, breakdown: "path", from, to, values: [{ value, perDay }] });
}

function view(type?: "bars" | "line"): string {
  const range = resolveRange({ ok: true, range: "30d" } as never, NOW, null);
  const out =
    type === undefined
      ? renderPathView(fx.reading, SITE, "/a", range, NOW, "/back")
      : renderPathView(fx.reading, SITE, "/a", range, NOW, "/back", type);
  return out.markup.toString();
}

const paths = (markup: string, cls: string) =>
  [...markup.matchAll(new RegExp(`<path class="${cls}" d="([^"]*)"`, "g"))].map((m) => m[1] ?? "");

describe("the one-page chart as a line", () => {
  test("R290: with line, one accent line path and one area path replace the bars", () => {
    seed(BEFORE, START, "/a", 5);
    seed(START, DUE, "/a", 10);
    const markup = view("line");
    expect(paths(markup, "ln")).toHaveLength(1);
    expect(paths(markup, "area")).toHaveLength(1);
    expect(markup).not.toContain('class="pv-bar"');
    // The comparison line, the readings and the legend stay.
    expect(markup).toContain('class="pv-before"');
    expect(markup).toContain("Page views that day");
    expect(markup.match(/class="slot/g)).toHaveLength(30);
  });

  test("R289: the one-page legend carries the line swatch with line and the bar swatch with bars", () => {
    seed(BEFORE, START, "/a", 5);
    seed(START, DUE, "/a", 10);
    const legend = (markup: string) =>
      /<p class="path-legend">[\s\S]*?<\/p>/.exec(markup)?.[0] ?? "";
    expect(legend(view("line"))).toContain('class="sw-now"');
    expect(legend(view("line"))).not.toContain("swatch pv-bar");
    expect(legend(view("bars"))).toContain('<span class="swatch pv-bar"></span>');
    expect(legend(view("bars"))).not.toContain("sw-now");
  });

  test("R290: a day not listed breaks the line and is still the pale box", () => {
    seed(BEFORE, START, "/a", 5);
    seed(START, day("2023-12-25"), "/a", 10);
    seed(day("2023-12-25"), day("2023-12-26"), "/b", 10);
    seed(day("2023-12-26"), DUE, "/a", 10);
    const markup = view("line");
    expect(paths(markup, "ln")).toHaveLength(1);
    // Two runs of days: two strokes in the one path, two outlines in the area.
    expect(paths(markup, "ln")[0]?.match(/M/g)).toHaveLength(2);
    expect(paths(markup, "area")[0]?.match(/Z/g)).toHaveLength(2);
    expect(markup).toContain('class="pv-box"');
  });

  test("R290: bars are the default and give the same output as the type named", () => {
    seed(BEFORE, START, "/a", 5);
    seed(START, DUE, "/a", 10);
    const bars = view();
    expect(view("bars")).toBe(bars);
    expect(bars).toContain('class="pv-bar"');
    expect(bars).not.toContain('class="pv-line"');
    expect(bars).not.toContain('class="area"');
  });

  test("R290: both charts draw the line and area with the shared function", () => {
    for (const file of ["chart.ts", "path-view.ts"]) {
      const source = readFileSync(new URL(`./${file}`, import.meta.url), "utf8");
      expect(source).toContain('from "./line-drawing"');
      expect(source).toContain("linePaths(");
    }
  });
});

describe("linePaths", () => {
  const p = (value: number | null, extra: Partial<Point> = {}): Point => ({
    key: "k",
    label: "k",
    value,
    estimate: false,
    partial: false,
    pending: false,
    ...extra,
  });
  const x = (i: number) => i * 10;
  const y = (v: number) => 100 - v;

  test("R290: a missing bucket ends the line, a lone bucket is a dot, a partial segment is dashed", () => {
    const points = [p(10), p(20), p(null), p(30), p(null), p(40), p(50, { partial: true })];
    const out = linePaths(points, -1, x, y, 100);
    expect(out.solid).toBe("M0 90L10 80 M30 70h.01");
    expect(out.dashed).toBe("M50 60L60 50");
    expect(out.area.match(/Z/g)).toHaveLength(2);
  });

  test("R290: the open bucket is left out of the line", () => {
    const out = linePaths([p(10), p(20), p(30)], 2, x, y, 100);
    expect(out.solid).toBe("M0 90L10 80");
  });

  test("R290: the Traffic chart draws its line and area through the shared function", () => {
    const points = [p(10), p(20), p(null), p(30), p(40)];
    const svg = renderMeasureChart({
      title: "t",
      description: "d",
      current: points,
      previous: null,
      format: (q) => String(q.value),
      open: -1,
      type: "line",
    }).toString();
    expect(svg).toContain('<path class="now"');
    expect(svg).toContain('<path class="soft"');
  });
});

describe("the one-page chart marks the bucket read", () => {
  // The dot has the markup of Traffic's (chart-bars.test.ts R294): class read then, data-pct, hidden, heights in data-y.
  for (const type of ["bars", "line"] as const) {
    test(`R294: with ${type}, the one-page markup has the guide line and the read dots like Traffic`, () => {
      seed(BEFORE, START, "/a", 5);
      seed(START, DUE, "/a", 10);
      const markup = view(type);
      // The guide and the dot on the comparison line, served hidden, with a height for each of the 30 buckets.
      expect(markup).toContain('<line class="guide" display="none"');
      const then = /<circle class="read then" data-pct="" display="none"[^>]*data-y="([^"]*)"/.exec(
        markup,
      );
      expect(then?.[1]?.split(" ")).toHaveLength(30);
      const now = /<circle class="read now" data-pct=""[^>]*data-y="([^"]*)"/.exec(markup);
      if (type === "line") expect(now?.[1]?.split(" ")).toHaveLength(30);
      else expect(now).toBeNull();
    });
  }
});
