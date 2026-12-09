import { describe, expect, test } from "bun:test";
import { CSS } from "./assets";
import { renderChart, renderMeasureChart } from "./chart";
import type { Point } from "./series";
import { peakReading } from "./traffic";

const full = (label: string, value: number | null, extra: Partial<Point> = {}): Point => ({
  key: label,
  label,
  value,
  estimate: false,
  partial: false,
  pending: false,
  ...extra,
});
const many = (count: number): Point[] =>
  Array.from({ length: count }, (_, i) => full(`d${i}`, 10 + (i % 7)));
const format = (p: Point) => String(p.value);

function draw(
  current: readonly Point[],
  extra: {
    previous?: readonly Point[] | null;
    open?: number;
    tag?: { index: number; text: string };
  } = {},
): string {
  return renderMeasureChart({
    title: "t",
    description: "d",
    current,
    previous: extra.previous ?? null,
    format,
    open: extra.open ?? -1,
    ...(extra.tag === undefined ? {} : { tag: extra.tag }),
  }).toString();
}

/** The rects of the bars layer: class, bucket, left edge and width, in percent of the plot. */
function rects(markup: string) {
  const found = markup.matchAll(
    /<rect class="([^"]*)"[^>]*? data-i="(\d+)" x="([\d.]+)%" y="[\d.]+%" width="([\d.]+)%"/g,
  );
  return [...found].map((m) => ({
    cls: m[1] ?? "",
    i: Number(m[2]),
    x: Number(m[3]),
    width: Number(m[4]),
  }));
}

describe("the Traffic chart as bars", () => {
  test("R289: every bucket is one bar from the baseline, and the line's drawing is not there", () => {
    const svg = draw(many(12), { previous: many(12) });
    expect(svg.match(/<rect class="bar"/g)).toHaveLength(12);
    expect(svg).toContain('<svg class="bars"');
    expect(svg).not.toContain('class="now"');
    expect(svg).not.toContain('class="soft"');
    // Each bar ends on the baseline.
    for (const m of svg.matchAll(/<rect class="bar"[^>]* y="([\d.]+)%" [^>]*height="([\d.]+)%"/g))
      expect(Number(m[1]) + Number(m[2])).toBeCloseTo(100, 2);
  });

  test("R290: with line the range is a line over an area and no bars are drawn", () => {
    const svg = renderMeasureChart({
      title: "t",
      description: "d",
      current: many(5),
      previous: many(5),
      format,
      open: -1,
      type: "line",
    }).toString();
    expect(svg).toContain('<path class="now" d="M');
    expect(svg).toContain('<path class="soft"');
    expect(svg).not.toContain('class="bars"');
    expect(svg).not.toContain("<rect");
  });

  test("R291: a bar is 80% of its bucket and centred up to 90 buckets, and the bars touch at 91", () => {
    const at90 = rects(draw(many(90)));
    expect(at90).toHaveLength(90);
    for (const r of at90) {
      expect(r.width).toBeCloseTo((100 / 90) * 0.8, 2);
      expect(r.x).toBeCloseTo(r.i * (100 / 90) + ((100 / 90) * 0.2) / 2, 2);
    }
    expect(draw(many(90))).not.toContain("touching");
    const at91 = rects(draw(many(91)));
    expect(at91).toHaveLength(91);
    expect(draw(many(91))).toContain('<svg class="bars touching"');
    for (const [i, r] of at91.entries()) {
      expect(r.width).toBeCloseTo(100 / 91, 2);
      expect(r.x).toBeCloseTo(i * (100 / 91), 2);
    }
  });

  test("R292: each state takes the class its bar has in renderChart", () => {
    const states: [string, Point][] = [
      ["a figure", full("s", 7)],
      ["an estimate", full("s", 7, { estimate: true })],
      ["incomplete", full("s", 7, { partial: true })],
      ["an estimate that is incomplete", full("s", 7, { estimate: true, partial: true })],
      ["zero", full("s", 0)],
      ["no data", full("s", null)],
      ["not listed", full("s", null, { unlisted: true })],
      ["not yet collected", full("s", null, { pending: true })],
    ];
    const classOf = (markup: string) =>
      [...markup.matchAll(/<rect class="([^"]*)"/g)][1]?.[1] ?? "none";
    for (const [name, p] of states) {
      const mine = classOf(draw([full("a", 5), p, full("b", 6)]));
      const theirs = classOf(
        renderChart({
          title: "t",
          description: "d",
          points: [full("a", 5), p, full("b", 6)],
          format,
        }).toString(),
      );
      expect(`${name}: ${mine}`).toBe(`${name}: ${theirs}`);
      expect(mine).not.toBe("none");
    }
  });

  test("R293: the bucket not over yet is an incomplete bar at its figure so far, not a fall to zero", () => {
    const svg = draw([full("a", 10), full("b", 20), full("c", 5)], { open: 2 });
    expect(rects(svg).map((r) => r.cls)).toEqual(["bar", "bar", "bar partial"]);
    expect(svg).not.toContain("bar zero");
    // Its height is its figure on the scale of the others: a quarter of the axis top of 20.
    const open = /<rect class="bar partial"[^>]*height="([\d.]+)%"/.exec(svg);
    expect(Number(open?.[1])).toBeCloseTo(25, 1);
  });

  test("R306: the peak tag has no dot and sits 6 px clear of the peak bar's edge, on the side with room", () => {
    const peakAt = (at: number) => many(20).map((p, i) => (i === at ? { ...p, value: 40 } : p));
    const tag = (index: number) => ({ index, text: "4× a usual day" });
    const svg = draw(peakAt(3), { tag: tag(3) });
    expect(svg).not.toContain("peak-dot");
    expect(svg).not.toContain("<circle");
    const bar = rects(svg).find((r) => r.i === 3);
    const box = /<foreignObject class="peak-box edge-r" x="([\d.]+)%"/.exec(svg);
    // The tag starts at the bar's right edge; the style sheet adds the 6 px.
    expect(Number(box?.[1])).toBeCloseTo((bar?.x ?? 0) + (bar?.width ?? 0), 2);
    expect(CSS).toMatch(/\.peak-box\.edge-r \.peak-tag span \{ margin-left: var\(--sp-6\); \}/);
    // Past 85% of the plot there is no room on the right: the tag is on the left, from the bar's left edge.
    const left = draw(peakAt(18), { tag: tag(18) });
    const edge = rects(left).find((r) => r.i === 18);
    const lbox = /<foreignObject class="peak-box edge-l" x="([\d.]+)%"/.exec(left);
    expect(Number(lbox?.[1])).toBeCloseTo(edge?.x ?? 0, 2);
    expect(left).not.toContain("edge-r");
    // In the middle both sides are written and the style sheet shows the one that fits the width.
    const both = draw(peakAt(14), { tag: tag(14) });
    expect(both).toContain("peak-box edge-r wide");
    expect(both).toContain("peak-box edge-l narrow");
  });

  test("R294: a dot for the comparison line is served hidden, with the height of the preceding bucket", () => {
    const svg = draw([full("a", 10), full("b", 20)], {
      previous: [full("p", 20), full("q", null)],
    });
    expect(svg).toContain(
      '<circle class="read then" data-pct="" display="none" cx="0" cy="0" r="4" data-y="0 -"',
    );
    expect(draw([full("a", 10)])).not.toContain("read then");
    expect(CSS).toContain(".bars rect.bar.on");
  });

  test("R289: the reading line's key is the one-page legend's bar key with bars, the line key with line", () => {
    const words = { noun: "visits", same: "day" };
    const read = (type?: "bars" | "line") =>
      peakReading(many(3), null, words, String, -1, type).toString();
    expect(read()).toContain('<span class="swatch pv-bar"></span>');
    expect(read()).not.toContain("sw-now");
    expect(read("line")).toContain('class="sw-now"');
  });
});
