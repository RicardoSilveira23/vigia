import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { renderPathView } from "./path-view";
import { resolveRange } from "./range";
import { seedBreakdown } from "./seed";
import { type Fixture, fixture } from "./test-support";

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
  const view = (): string =>
    renderPathView(
      fx.reading,
      SITE,
      "/a",
      resolveRange({ ok: true, range: "30d" } as never, NOW, null),
      NOW,
      "/back",
    ).markup.toString();

  test("R318, R319: a seeded spike gets the ring and 'N× a usual day' on its day", () => {
    seed(START, day("2023-12-30"), 10);
    seed(day("2023-12-30"), day("2023-12-31"), 60);
    seed(day("2023-12-31"), DUE, 10);
    const markup = view();
    expect(markup).toContain("<span>6× a usual day</span>");
    expect(markup).toContain('<circle class="peak-dot"');
    // 30 December is the 15th of the 31 buckets: centred at 14.5 / 31, the peak on the axis top.
    const m = mark(markup);
    expect(m.cx).toBeCloseTo((14.5 / 31) * 100, 2);
    expect(m.cls).toContain("edge-r");
    expect(m.cy).toBeLessThan(12 / 2.4);
  });

  test("R318: the ring is on the bar's top and the tag is on the left past the middle of the plot", () => {
    seed(START, day("2024-01-08"), 10);
    seed(day("2024-01-08"), day("2024-01-09"), 40);
    seed(day("2024-01-09"), DUE, 10);
    const markup = view();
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
    const markup = view();
    expect(markup).not.toContain("peak-mark");
    expect(markup).not.toContain("a usual day");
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
    ).markup.toString();
    expect(markup).toContain("Page views per month");
    expect(markup).not.toContain("peak-mark");
  });
});
