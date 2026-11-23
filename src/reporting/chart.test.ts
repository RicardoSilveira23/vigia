import { describe, expect, test } from "bun:test";
import { lineItems, renderChart, renderLineChart, renderTable } from "./chart";
import type { Point } from "./series";

const point = (label: string, value: number | null, estimate = false): Point => ({
  key: label,
  label,
  value,
  estimate,
  partial: false,
  pending: false,
});

const POINTS = [
  point("2024-01-01", 10),
  point("2024-01-02", 0),
  point("2024-01-03", null),
  point("2024-01-04", 20, true),
];

function chart(points: readonly Point[] = POINTS): string {
  return renderChart({ title: "Visits per day", description: "Bars.", points }).toString();
}

describe("chart", () => {
  test("R43: one svg with a role, a title, a description, a viewBox and no style or script", () => {
    const svg = chart();
    expect(svg.match(/<svg/g)).toHaveLength(1);
    expect(svg).toContain('role="img"');
    expect(svg).toContain("<title>Visits per day</title>");
    expect(svg).toContain("<desc>Bars.</desc>");
    expect(svg).toMatch(/viewBox="0 0 \d+ \d+" width="\d+" height="\d+"/);
    expect(svg).not.toMatch(/style=|<script|\son[a-z]+=|xmlns|https?:|\/\//i);
  });

  test("R39: a gap is a full-height mark titled no data; a zero is a bar of height 0; the two differ", () => {
    const svg = chart();
    expect(svg).toMatch(
      /<rect class="gap"[^>]*height="184"[^>]*data-label="2024-01-03: no data"><title>no data<\/title><\/rect>/,
    );
    expect(svg).toMatch(/<rect class="bar zero"[^>]*height="0"[^>]*data-label="2024-01-02: 0"/);
    expect(svg).toContain('<rect class="gap" fill="none"');
    expect(svg.match(/class="gap"/g)).toHaveLength(1);
    expect(svg.match(/class="bar zero"/g)).toHaveLength(1);
  });

  test("R41: a sampled bar has its own class and an estimate label", () => {
    expect(chart()).toMatch(
      /<rect class="bar estimate"[^>]*data-label="2024-01-04: ~20 \(estimate\)"/,
    );
  });

  test("R43: the axis carries 0, the largest value and the first, middle and last labels", () => {
    const axis = /<g class="axis">([\s\S]*?)<\/g>/.exec(chart())?.[1] ?? "";
    for (const text of [">0<", ">20<", ">2024-01-01<", ">2024-01-03<", ">2024-01-04<"]) {
      expect(axis).toContain(text);
    }
  });

  test("R43: bar heights follow the values", () => {
    const heights = [...chart().matchAll(/<rect class="bar[^"]*"[^>]*height="([\d.]+)"/g)].map(
      (m) => Number(m[1]),
    );
    expect(heights).toEqual([92, 0, 184]);
  });

  test("R52: a hostile label is text in the labels and the table", () => {
    const hostile = '<script>x</script>"';
    const svg = chart([point(hostile, 1)]);
    expect(svg).not.toContain("<script>");
    expect(svg).toContain("&lt;script&gt;x&lt;/script&gt;&quot;");
    const table = renderTable({
      caption: hostile,
      period: "Day",
      measure: "Visits",
      points: [point(hostile, 1)],
    }).toString();
    expect(table).not.toContain("<script>");
  });

  test("R43: the table has a caption, scoped headers and one row per point, a gap reading no data", () => {
    const table = renderTable({
      caption: "Visits per day",
      period: "Day (UTC)",
      measure: "Visits",
      points: POINTS,
    }).toString();
    expect(table).toContain('<div class="scroll">');
    expect(table).toContain("<caption>Visits per day</caption>");
    expect(table).toContain('<th scope="col">Visits</th>');
    expect(table.match(/<tr><th scope="row">/g)).toHaveLength(4);
    expect(table).toContain(
      '<th scope="row"><time datetime="2024-01-03">2024-01-03</time></th><td>no data</td>',
    );
    expect(table).toContain(
      '<th scope="row"><time datetime="2024-01-02">2024-01-02</time></th><td>0</td>',
    );
    expect(table).toContain("<td>~20 (estimate)</td>");
  });

  test("R43: an empty series still draws a valid chart", () => {
    expect(chart([])).toContain("</svg>");
  });
});

describe("line chart", () => {
  const BASE = 192;
  const TOP = 8;
  const full = (label: string, value: number | null, extra: Partial<Point> = {}): Point => ({
    ...point(label, value),
    ...extra,
  });
  const line = (current: readonly Point[], previous: readonly Point[] | null = null): string =>
    renderLineChart({ title: "t", description: "d", current, previous }).toString();
  const pathOf = (svg: string, cls: string): string =>
    new RegExp(`<path class="${cls}" d="([^"]*)"`).exec(svg)?.[1] ?? "";
  /** The `[x, y]` pairs of a path, ignoring the dot's `h.01`. */
  const vertices = (d: string): [number, number][] =>
    [...d.matchAll(/[ML]([\d.]+) ([\d.]+)/g)].map((m) => [Number(m[1]), Number(m[2])]);

  test("R39: a run of one bucket is a dot, and a missing bucket ends the stroke", () => {
    const svg = line([full("a", 5), full("b", null), full("c", 7), full("d", 9)]);
    const d = pathOf(svg, "now");
    expect(d).toMatch(/^M[\d.]+ [\d.]+h\.01 M/);
    expect(d.match(/M/g)).toHaveLength(2);
    expect(svg).toContain('<rect class="gap"');
  });

  test("R39: a zero sits on the baseline, a gap never does", () => {
    const svg = line([full("a", 4), full("b", 0), full("c", 8)]);
    const ys = vertices(pathOf(svg, "now")).map((v) => v[1]);
    expect(ys[1]).toBe(BASE);
    expect(ys[0]).not.toBe(BASE);
    const gap = line([full("a", 4), full("b", null), full("c", 8)]);
    expect(vertices(pathOf(gap, "now")).some((v) => v[1] === BASE)).toBe(false);
  });

  test("R66: both lines share one scale and a vertex is as high as its value", () => {
    const svg = line([full("a", 10), full("b", 5)], [full("a", 20), full("b", 0)]);
    const now = vertices(pathOf(svg, "now"));
    const then = vertices(pathOf(svg, "then"));
    // The largest figure of either line is the top of the axis.
    expect(then[0]?.[1]).toBe(TOP);
    expect(svg).toContain(">20</text>");
    expect(now[0]?.[1]).toBe(BASE - (10 / 20) * (BASE - TOP));
    expect(now[1]?.[1]).toBe(BASE - (5 / 20) * (BASE - TOP));
    expect(then[1]?.[1]).toBe(BASE);
  });

  test("R66: preceding buckets past the last current one are not drawn and do not set the scale", () => {
    const svg = line([full("a", 10), full("b", 10)], [full("a", 5), full("b", 5), full("c", 500)]);
    const xs = [...vertices(pathOf(svg, "now")), ...vertices(pathOf(svg, "then"))].map((v) => v[0]);
    expect(Math.max(...xs)).toBeLessThanOrEqual(632);
    expect(vertices(pathOf(svg, "then"))).toHaveLength(2);
    expect(svg).toContain(">10</text>");
    expect(lineItems([full("a", 1)], [full("a", null), full("b", 3)]).map((i) => i.label)).toEqual([
      "This period",
    ]);
  });

  test("R39: a partial bucket that starts a run or stands alone gets a dashed marker, so the legend's partial is drawn", () => {
    const points = [
      full("a", 5, { partial: true }),
      full("b", 6),
      full("c", null),
      full("d", 7, { partial: true }),
    ];
    const svg = line(points);
    expect(svg.match(/<circle class="marker partial"/g)).toHaveLength(2);
    expect(lineItems(points, null).map((i) => i.label)).toContain("partial");
    // A partial bucket inside a run is drawn by the dashed segment into it, with no marker.
    const inner = line([full("a", 5), full("b", 6, { partial: true })]);
    expect(inner).toContain('<path class="now partial"');
    expect(inner).not.toContain("<circle");
  });

  test("R39: the legend has a key for each form of the partial mark that is drawn", () => {
    const keys = (points: Point[]) => lineItems(points, null).map((i) => i.cls);
    expect(keys([full("a", 5), full("b", 6, { partial: true })])).toContain("k-dash");
    expect(keys([full("a", 5), full("b", 6, { partial: true })])).not.toContain("k-lone");
    expect(keys([full("a", 5, { partial: true }), full("b", 6)])).toContain("k-lone");
    expect(keys([full("a", 5, { partial: true }), full("b", 6)])).not.toContain("k-dash");
  });

  test("R41: an estimate marker carries its bucket's label and shrinks on a dense range", () => {
    const dense = Array.from({ length: 168 }, (_, i) =>
      full(`h${i}`, 5, i === 3 ? { estimate: true } : {}),
    );
    const svg = line(dense);
    expect(svg).toMatch(
      /<circle class="marker" [^>]*r="1\.5[^"]*" data-label="h3: ~5 \(estimate\)"/,
    );
    const few = line([full("a", 5, { estimate: true }), full("b", 6)]);
    expect(few).toMatch(/<circle class="marker" [^>]*r="5" data-label="a: ~5 \(estimate\)"/);
  });
});
