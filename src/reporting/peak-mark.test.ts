import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { CSS } from "./assets";
import { type ChartType, renderMeasureChart } from "./chart";
import { renderPathView } from "./path-view";
import { resolveRange } from "./range";
import { seedBreakdown } from "./seed";
import type { Point } from "./series";
import { type Fixture, fixture } from "./test-support";

const full = (label: string, value: number | null): Point => ({
  key: label,
  label,
  value,
  estimate: false,
  partial: false,
  pending: false,
});
/** `count` buckets of 10, with `value` at `at`: the top of the axis is 40 for a value of 40. */
const spiked = (count: number, at: number, value = 40): Point[] =>
  Array.from({ length: count }, (_, i) => full(`d${i}`, i === at ? value : 10));

function draw(points: readonly Point[], at: number, type: ChartType): string {
  return renderMeasureChart({
    title: "t",
    description: "d",
    current: points,
    previous: null,
    format: (p) => String(p.value),
    open: -1,
    type,
    tag: { index: at, text: "4× a usual day" },
  }).toString();
}

/** The ring and the tag box of the peak mark. */
function mark(markup: string) {
  const ring = /<circle class="peak-dot" cx="([\d.]+)%" cy="([\d.]+)%" r="4"/.exec(markup);
  const box = /<foreignObject class="(peak-box[^"]*)" x="([\d.]+)%" y="([\d.]+)%?"/.exec(markup);
  return {
    cx: Number(ring?.[1]),
    cy: Number(ring?.[2]),
    cls: box?.[1] ?? "",
    x: Number(box?.[2]),
    y: Number(box?.[3]),
    boxes: markup.match(/<foreignObject/g)?.length ?? 0,
  };
}

describe("the peak mark on the count charts", () => {
  test("R316: with bars the ring is at the top centre of the peak bar", () => {
    const svg = draw(spiked(20, 3, 30), 3, "bars");
    const bar = /<rect class="bar" data-i="3" x="([\d.]+)%" y="([\d.]+)%" width="([\d.]+)%"/.exec(
      svg,
    );
    const m = mark(svg);
    expect(Number(bar?.[1]) + Number(bar?.[3]) / 2).toBeCloseTo(m.cx, 2);
    expect(Number(bar?.[2])).toBeCloseTo(m.cy, 2);
    expect(m.cx).toBeCloseTo(17.5, 2);
  });

  test("R316: the line type rings the same bucket at the same place", () => {
    const bars = mark(draw(spiked(20, 3, 30), 3, "bars"));
    const line = mark(draw(spiked(20, 3, 30), 3, "line"));
    expect(line.cx).toBeCloseTo(bars.cx, 2);
    expect(line.cy).toBeCloseTo(bars.cy, 2);
  });

  test("R317: the tag is on the right of the ring up to 50% of the plot and on its left past it, for both types", () => {
    for (const type of ["bars", "line"] as const) {
      // 20 buckets: bucket 9 is centred at 47.5%, bucket 10 at 52.5%; 100 buckets: 49 at 49.5%, 50 at 50.5%.
      for (const [count, at, side] of [
        [20, 9, "r"],
        [20, 10, "l"],
        [100, 49, "r"],
        [100, 50, "l"],
        [10, 4, "r"],
        [10, 5, "l"],
        [10, 9, "l"],
      ] as const) {
        const m = mark(draw(spiked(count, at), at, type));
        expect(m.cls).toContain(`edge-${side}`);
        expect(m.boxes).toBe(1);
        // The box starts at the ring's centre; the style sheet puts it level with it and 6 px clear of the ring.
        expect(m.x).toBeCloseTo(m.cx, 2);
      }
    }
    expect(CSS).toMatch(
      /\.peak-box\.edge-r \.peak-tag span \{ margin-left: calc\(var\(--sp-4\) \+ var\(--sp-6\)\); \}/,
    );
    expect(CSS).toMatch(/\.peak-box\.edge-r \{ transform: translate\(0, -50%\); \}/);
    expect(CSS).toMatch(/\.peak-box\.edge-l \{ transform: translate\(-100%, -50%\); \}/);
    // The 85% and narrow-screen cases are gone.
    expect(CSS).not.toContain("peak-flip");
    expect(CSS).not.toContain("peak-left");
  });

  test("R317: the box is level with the ring: its y is the ring's", () => {
    for (const type of ["bars", "line"] as const) {
      const m = mark(draw(spiked(20, 3, 25), 3, type));
      expect(m.y).toBeCloseTo(m.cy, 2);
      expect(m.cls).not.toContain("peak-top");
    }
  });

  test("R320: a ring less than 12 px below the plot's top puts the tag's top on that edge, at every plot height", () => {
    for (const type of ["bars", "line"] as const) {
      // The peak is the axis top (0%): the box is moved to the plot's top; the ring stays.
      const m = mark(draw(spiked(20, 3, 40), 3, type));
      expect(m.cy).toBeCloseTo(0, 2);
      expect(m.cls).toContain("peak-top");
      expect(m.y).toBe(0);
    }
    expect(CSS).toMatch(/\.peak-box\.peak-top\.edge-r \{ transform: none; \}/);
    expect(CSS).toMatch(/\.peak-box\.peak-top\.edge-l \{ transform: translate\(-100%, 0\); \}/);
  });

  test("R320: between 12 px of 260 and 12 px of 180 the box is clamped on the phone only", () => {
    // 5% of 260 is 13 px (clear) and of 180 is 9 px (near the top).
    const svg = draw([full("a", 10), full("b", 100), full("c", 94)], 2, "bars");
    const m = mark(svg);
    expect(m.cy).toBeGreaterThan(4.62);
    expect(m.cy).toBeLessThan(6.66);
    expect(m.cls).toContain("peak-top-narrow");
    expect(m.y).toBeCloseTo(m.cy, 2);
    expect(CSS).toMatch(/@media \(max-width: 699px\) \{\s*\.peak-box\.peak-top-narrow \{ y: 0; \}/);
  });
});

describe("the peak mark on the one-page chart", () => {
  const SITE = "example.com";
  const NOW = new Date("2024-01-15T12:00:00Z");
  // 30d is the whole days 16 December to 14 January (R333) and today as one more bar: 31 buckets.
  const START = new Date("2023-12-16T00:00:00Z");
  const DUE = new Date("2024-01-15T00:00:00Z");
  const day = (s: string) => new Date(`${s}T00:00:00Z`);
  let fx: Fixture;
  beforeEach(() => {
    fx = fixture();
  });
  afterEach(() => fx.close());

  const seed = (from: Date, to: Date, perDay: number) =>
    seedBreakdown(fx.store, {
      site: SITE,
      breakdown: "path",
      from,
      to,
      values: [{ value: "/a", perDay }],
    });
  const view = (type: ChartType): string =>
    renderPathView(
      fx.reading,
      SITE,
      "/a",
      resolveRange({ ok: true, range: "30d" } as never, NOW, null),
      NOW,
      "/back",
      type,
    ).markup.toString();

  test("R318, R319: a seeded spike gets the ring and 'N× a usual day' on its day, with either type", () => {
    seed(START, day("2023-12-30"), 10);
    seed(day("2023-12-30"), day("2023-12-31"), 60);
    seed(day("2023-12-31"), DUE, 10);
    for (const type of ["bars", "line"] as const) {
      const markup = view(type);
      expect(markup).toContain("<span>6× a usual day</span>");
      expect(markup).toContain('<circle class="peak-dot"');
      // 30 December is the 15th of the 31 buckets: centred at 14.5 / 31, the peak on the axis top.
      const m = mark(markup);
      expect(m.cx).toBeCloseTo((14.5 / 31) * 100, 2);
      expect(m.cls).toContain("edge-r");
      expect(m.cy).toBeLessThan(12 / 2.4);
    }
  });

  test("R318: the ring is on the bar's top and the tag is on the left past the middle of the plot", () => {
    seed(START, day("2024-01-08"), 10);
    seed(day("2024-01-08"), day("2024-01-09"), 40);
    seed(day("2024-01-09"), DUE, 10);
    const markup = view("bars");
    const m = mark(markup);
    // 8 January is the 24th bucket (23 days after 16 December), centred at 23.5 / 31.
    expect(m.cx).toBeCloseTo((23.5 / 31) * 100, 2);
    expect(m.cls).toContain("edge-l");
    // The ring's height is the bar's top: the same as the slot's rect (240 px high).
    const bar = [...markup.matchAll(/<rect class="pv-bar" x="74.1935%" y="(-?[\d.]+)"/g)][0];
    expect(Number(bar?.[1]) + 2).toBeCloseTo((m.cy / 100) * 240, 0);
  });

  test("R318: a flat path has no ring and no tag", () => {
    seed(START, DUE, 10);
    for (const type of ["bars", "line"] as const) {
      const markup = view(type);
      expect(markup).not.toContain("peak-mark");
      expect(markup).not.toContain("a usual day");
    }
  });
  test("R318: a month missing a day or not over is neither the peak nor in the median", () => {
    // 12 whole months of 2023 and the running month: January 2023 is stored from the 15th only (a day
    // is missing), and January 2024 is not over; neither is the peak nor in the median.
    seed(day("2023-01-15"), day("2023-02-01"), 1000);
    seed(day("2023-02-01"), day("2024-01-01"), 10);
    seed(day("2024-01-01"), DUE, 1000);
    const markup = renderPathView(
      fx.reading,
      SITE,
      "/a",
      resolveRange({ ok: true, range: "12m" } as never, NOW, null),
      NOW,
      "/back",
      "bars",
    ).markup.toString();
    expect(markup).toContain("Page views per month");
    expect(markup).not.toContain("peak-mark");
  });
});
