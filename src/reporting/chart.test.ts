import { describe, expect, test } from "bun:test";
import { CSS } from "./assets";
import {
  lineItems,
  readingLines,
  renderChart,
  renderComparisonTable,
  renderLineChart,
  renderMeasureChart,
  renderSeriesChart,
  renderSeriesTable,
  renderStackedChart,
  renderTable,
} from "./chart";
import { scaleTop } from "./scale";
import { formatNumber, type Point } from "./series";
import { exact } from "./traffic";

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

  test("R43: the axis carries 0, the top and the first, middle and last labels", () => {
    const markup = chart();
    const values = /<div class="y-axis">([\s\S]*?)<\/div>/.exec(markup)?.[1] ?? "";
    expect([...values.matchAll(/<span>([^<]*)<\/span>/g)].map((m) => m[1])).toEqual([
      "20",
      "15",
      "10",
      "5",
      "0",
    ]);
    const buckets = /<div class="x-axis">([\s\S]*?)<\/div>/.exec(markup)?.[1] ?? "";
    for (const text of [">2024-01-01<", ">2024-01-03<", ">2024-01-04<"]) {
      expect(buckets).toContain(text);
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

  test("R111: every figure cell of a figures table names its column, escaped, so it can stack on a phone", () => {
    const hostile = '<b>"x"</b>';
    const series = renderSeriesTable({
      caption: "Requests per day",
      period: "Day",
      series: [
        { name: hostile, points: POINTS },
        { name: "Not found or refused (4xx)", points: POINTS },
        { name: "Server error (5xx)", points: POINTS },
      ],
    }).toString();
    const cells = series.match(/<td[^>]*>/g) ?? [];
    expect(cells).toHaveLength(POINTS.length * 4);
    expect(cells.every((c) => /^<td data-label="[^"<]+">$/.test(c))).toBe(true);
    expect(series).toContain('data-label="&lt;b&gt;&quot;x&quot;&lt;/b&gt;"');
    expect(series).toContain('data-label="Not found or refused (4xx)"');
    expect(series).not.toContain("<b>");
    const one = renderTable({
      caption: "c",
      period: "Day",
      measure: "Visits",
      points: POINTS,
    }).toString();
    expect(one).toContain('<td data-label="Visits">');
    const compared = renderComparisonTable({
      caption: "c",
      period: "Day",
      measure: "Visits",
      current: POINTS,
      previous: POINTS,
    }).toString();
    expect((compared.match(/<td data-label="[^"]+">/g) ?? []).length).toBe(POINTS.length * 3);
  });

  test("R43: the table has a caption, scoped headers and one row per point, a gap reading no data", () => {
    const table = renderTable({
      caption: "Visits per day",
      period: "Day (UTC)",
      measure: "Visits",
      points: POINTS,
    }).toString();
    expect(table).toContain('<div class="tablebox">');
    expect(table).toContain("<caption>Visits per day</caption>");
    expect(table).toContain('<th scope="col">Visits</th>');
    expect(table.match(/<tr><th scope="row">/g)).toHaveLength(4);
    expect(table).toContain(
      '<th scope="row"><time datetime="2024-01-03">2024-01-03</time></th><td data-label="Visits">no data</td>',
    );
    expect(table).toContain(
      '<th scope="row"><time datetime="2024-01-02">2024-01-02</time></th><td data-label="Visits">0</td>',
    );
    expect(table).toContain('<td data-label="Visits">~20 (estimate)</td>');
  });

  test("R43: an empty series still draws a valid chart", () => {
    expect(chart([])).toContain("</svg>");
  });
});

describe("line chart", () => {
  const BASE = 184;
  const TOP = 0;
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
    expect(svg).toContain("<span>20</span>");
    expect(now[0]?.[1]).toBe(BASE - (10 / 20) * (BASE - TOP));
    expect(now[1]?.[1]).toBe(BASE - (5 / 20) * (BASE - TOP));
    expect(then[1]?.[1]).toBe(BASE);
  });

  test("R66: preceding buckets past the last current one are not drawn and do not set the scale", () => {
    const svg = line([full("a", 10), full("b", 10)], [full("a", 5), full("b", 5), full("c", 500)]);
    const xs = [...vertices(pathOf(svg, "now")), ...vertices(pathOf(svg, "then"))].map((v) => v[0]);
    expect(Math.max(...xs)).toBeLessThanOrEqual(632);
    expect(vertices(pathOf(svg, "then"))).toHaveLength(2);
    expect(svg).toContain("<span>12</span>");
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
    expect(lineItems(points, null).map((i) => i.label)).toContain("incomplete");
    // A partial bucket inside a run is drawn by the dashed segment into it, with no marker.
    const inner = line([full("a", 5), full("b", 6, { partial: true })]);
    expect(inner).toContain('<path class="now partial"');
    expect(inner).not.toContain('<circle class="marker');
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
describe("labels, axis and unfinished bucket", () => {
  const full = (label: string, value: number | null, extra: Partial<Point> = {}): Point => ({
    ...point(label, value),
    ...extra,
  });
  const kinds = (): string[] => {
    const points = [full("a", 5), full("b", 9), full("c", 7)];
    const series = [{ name: "One", cls: "s0", points }];
    return [
      renderChart({ title: "t", description: "d", points }).toString(),
      renderSeriesChart({ title: "t", description: "d", series }).toString(),
      renderStackedChart({
        title: "t",
        description: "d",
        points: { "2xx": points, "3xx": points, "4xx": points, "5xx": points, other: points },
      }).toString(),
      renderLineChart({
        title: "t",
        description: "d",
        current: points,
        previous: points,
      }).toString(),
    ];
  };

  test("R102: chart labels are text outside the scaled drawing", () => {
    for (const markup of kinds()) {
      const svg = /<svg[\s\S]*?<\/svg>/.exec(markup)?.[0] ?? "";
      // The drawing is the plot alone: no text in it, and its box is the plot's.
      expect(svg).not.toContain("<text");
      expect(svg).toContain('viewBox="0 0 640 184"');
      // The labels are text around it: a value on each of the five grid lines, three buckets below, no style attribute.
      expect(markup).toMatch(
        /<div class="y-axis">(?:<span>[^<]*<\/span>){4}<span>0<\/span><\/div>/,
      );
      expect(markup).toMatch(
        /<div class="x-axis"><span>.*?<\/span><span>.*?<\/span><span>.*?<\/span><\/div>/,
      );
      expect(markup.indexOf('<div class="y-axis">')).toBeLessThan(markup.indexOf("<svg"));
      expect(markup.indexOf("</svg>")).toBeLessThan(markup.indexOf('<div class="x-axis">'));
      expect(markup).not.toMatch(/style=/);
    }
  });

  test("R102: an hourly bucket label is its date over its time in one time element, so three fit at 375 px", () => {
    const hour = (key: string, tick: string): Point => ({
      ...point(key, 5),
      key,
      label: tick,
      tick,
    });
    const markup = chart([
      hour("2024-01-01T16:00:00Z", "Mon 1 Jan, 16:00"),
      hour("2024-01-02T04:00:00Z", "Tue 2 Jan, 04:00"),
      hour("2024-01-02T15:00:00Z", "Tue 2 Jan, 15:00"),
    ]);
    const labels = /<div class="x-axis">([\s\S]*?)<\/div>/.exec(markup)?.[1] ?? "";
    expect(labels).toContain(
      '<span><time datetime="2024-01-01T16:00Z"><span class="tick-date">Mon 1 Jan</span><span class="tick-time">16:00</span></time></span>',
    );
    expect(labels.match(/<time /g)).toHaveLength(3);
    expect(labels).not.toContain("style=");
  });

  test("R236: the value axis is four steps of 1, 1.5, 2, 2.5, 3, 4, 5, 6 or 8 times a power of ten, with a label on every grid line", () => {
    expect(scaleTop([349])).toBe(400);
    expect(scaleTop([3482])).toBe(4000);
    expect(scaleTop([5034])).toBe(6000);
    expect(scaleTop([1020])).toBe(1200);
    expect(scaleTop([5900])).toBe(6000);
    for (const [largest, top] of [
      [500, 600],
      [1, 1],
      [2, 2],
      [2.2, 2.4],
      [10, 10],
      [11, 12],
      [0.3, 0.32],
      [0.07, 0.08],
      [0, 4],
      [-4, 4],
      [Number.NaN, 4],
    ] as const) {
      expect(scaleTop([largest])).toBe(top);
    }
    const markup = chart([point("a", 349), point("b", 120)]);
    const values = /<div class="y-axis">([\s\S]*?)<\/div>/.exec(markup)?.[1] ?? "";
    expect([...values.matchAll(/<span>([^<]*)<\/span>/g)].map((m) => m[1])).toEqual([
      "400",
      "300",
      "200",
      "100",
      "0",
    ]);
    // Bars are drawn against that top, and the faint lines are at each quarter of the plot.
    const heights = [...markup.matchAll(/<rect class="bar"[^>]*height="([\d.]+)"/g)].map((m) =>
      Number(m[1]),
    );
    expect(heights).toEqual([160.54, 55.2]);
    const lines = [
      ...(/<g class="grid">([\s\S]*?)<\/g>/.exec(markup)?.[1] ?? "").matchAll(/y1="([\d.]+)"/g),
    ];
    expect(lines.map((m) => Number(m[1]))).toEqual([138, 92, 46, 0]);
    // Nothing drawn still has an axis from zero; a count is never a fraction, so 1 gets whole steps.
    expect(chart([point("a", 0)])).toContain(
      "<span>4</span><span>3</span><span>2</span><span>1</span><span>0</span>",
    );
    expect(chart([point("a", 1)])).toContain(
      "<span>4</span><span>3</span><span>2</span><span>1</span><span>0</span>",
    );
  });

  test("R104: an unfinished bucket is a hollow marker with no segment into it, named so far", () => {
    const points = [full("a", 5), full("b", 6), full("c", 8, { partial: true })];
    const svg = renderLineChart({
      title: "t",
      description: "d",
      current: points,
      previous: null,
      open: 2,
    }).toString();
    const d = /<path class="now" d="([^"]*)"/.exec(svg)?.[1] ?? "";
    // The line ends at the second bucket; the third is a marker at its value, dashed into by nothing.
    expect(d.match(/[ML]/g)).toHaveLength(2);
    expect(svg).not.toContain('class="now partial"');
    expect(svg).toMatch(
      /<circle class="marker so-far" cx="533\.33" cy="0" [^>]*data-label="c: 8 \(incomplete, so far\)"/,
    );
    expect(svg.match(/<circle class="marker/g)).toHaveLength(1);
    // The legend names it, and the figures table reads it the same way.
    const items = lineItems(points, null, 2);
    expect(items.find((i) => i.cls === "k-open")?.label).toBe("so far");
    expect(items.map((i) => i.cls)).not.toContain("k-lone");
    expect(items.map((i) => i.cls)).not.toContain("k-dash");
    const table = renderComparisonTable({
      caption: "c",
      period: "Day",
      measure: "Visits",
      current: points.map((p) => (p.partial ? { ...p, key: "c" } : p)),
      previous: null,
      format: (p) => `${p.value}${p.partial ? " (incomplete)" : ""}`,
      open: 2,
    }).toString();
    expect(table).toContain('<td data-label="Visits, this period">8 (incomplete, so far)</td>');
    expect(table).not.toContain("(incomplete)");
    // Without an open bucket nothing changes: the partial bucket is dashed into.
    const before = renderLineChart({
      title: "t",
      description: "d",
      current: points,
      previous: null,
    });
    expect(before.toString()).toContain('<path class="now partial"');
    // A bar chart keeps its lighter bar with a dashed outline.
    expect(chart([full("a", 5, { partial: true })])).toContain('<rect class="bar partial"');
    // No view of the seeded preview draws an unfinished single-series bar, so the touch run cannot read it: the sheet text is the contract.
    expect(CSS).toMatch(/\.bar\.partial \{[^}]*stroke-dasharray/);
  });

  test("R105: each chart serves a hidden circle per drawn series with its height at every bucket, and a hidden reading", () => {
    const markup = chart([point("a", 10), point("b", 20), point("c", null)]);
    expect(markup).toContain(
      '<circle class="read bar" display="none" cx="0" cy="0" r="4" data-y="92 0 -" />',
    );
    expect(markup).toContain('<p class="reading" aria-hidden="true" hidden></p>');
    const line = renderLineChart({
      title: "t",
      description: "d",
      current: [point("a", 10), point("b", 20)],
      previous: [point("a", 5), point("b", 20)],
    }).toString();
    expect(line.match(/<circle class="read /g)).toHaveLength(2);
    expect(line).toContain('class="read then" display="none" cx="0" cy="0" r="4" data-y="138 0"');
    expect(line).toContain('class="read now" display="none" cx="0" cy="0" r="4" data-y="92 0"');
  });
});

describe("the Traffic chart", () => {
  const full = (label: string, value: number | null, extra: Partial<Point> = {}): Point => ({
    key: label,
    label,
    value,
    estimate: false,
    partial: false,
    pending: false,
    ...extra,
  });
  const draw = (current: readonly Point[], previous: readonly Point[] | null, open = -1) =>
    renderMeasureChart({
      title: "t",
      description: "d",
      current,
      previous,
      format: (p) => String(p.value),
      open,
    }).toString();

  test("R158: the range is a solid line over a soft area, the preceding range a dashed line, on one scale", () => {
    const svg = draw(
      [full("a", 10), full("b", 20), full("c", 40)],
      [full("p", 40), full("q", 10), full("r", 20)],
    );
    expect(svg).toContain('<path class="then" d="M');
    expect(svg).toContain('<path class="now" d="M');
    expect(svg).toMatch(/<path class="soft" fill="url\(#measure-area\)" d="M[^"]*Z"/);
    expect(svg).toContain('viewBox="0 0 1000 260" preserveAspectRatio="none"');
    // One scale: the highest value of either range sits at the same height, on the axis top of 40.
    const top = 260 - (40 / 40) * 260;
    const then = /<path class="then" d="([^"]*)"/.exec(svg)?.[1] ?? "";
    const now = /<path class="now" d="([^"]*)"/.exec(svg)?.[1] ?? "";
    expect(then).toContain(` ${String(Number(top.toFixed(2)))}`);
    expect(now).toContain(` ${String(Number(top.toFixed(2)))}`);
    // Three grid lines, a baseline, value labels at the top, middle and zero (R232), no reading box beside the bucket.
    expect(svg).toContain('<path class="guides" d="M0 65H1000M0 130H1000M0 195H1000" />');
    expect(svg).toContain('<path class="baseline"');
    expect(svg).toContain(
      '<div class="y-axis"><span>40</span><span>30</span><span>20</span><span>10</span><span>0</span></div>',
    );
    expect(svg).not.toContain('class="reading"');
    // The pointer rule is hidden as served; no style attribute and no script.
    expect(svg).toContain('<line class="guide" display="none"');
    expect(svg).not.toMatch(/\sstyle=|<script/);
  });

  test("R236: an axis of counts has whole-number steps", () => {
    expect(scaleTop([3], { whole: true })).toBe(4);
    expect(scaleTop([5], { whole: true })).toBe(8);
    expect(scaleTop([1020], { whole: true })).toBe(1200);
    expect(scaleTop([3])).toBe(3.2);
    for (let largest = 1; largest <= 50; largest++) {
      const top = scaleTop([largest], { whole: true });
      expect(top).toBeGreaterThanOrEqual(largest);
      for (const k of [1, 2, 3, 4]) expect(Number.isInteger((top * k) / 4)).toBe(true);
    }
    expect(scaleTop([0.05], { whole: true })).toBe(4);
  });

  test("R236: the Traffic chart of visits or page views writes whole labels on whole steps for a small peak", () => {
    const labels = (peak: number) => {
      const svg = renderMeasureChart({
        title: "t",
        description: "d",
        current: [full("a", 1), full("b", peak)],
        previous: null,
        format: (p) => String(p.value),
        axis: formatNumber,
        open: -1,
      }).toString();
      return [
        ...(/<div class="y-axis">(.*?)<\/div>/s.exec(svg)?.[1] ?? "").matchAll(
          /<span>([^<]*)<\/span>/g,
        ),
      ].map((m) => m[1]);
    };
    expect(labels(3)).toEqual(["4", "3", "2", "1", "0"]);
    expect(labels(5)).toEqual(["8", "6", "4", "2", "0"]);
  });

  test("R232: a measure that is not a count writes its axis values exactly, however small", () => {
    expect(exact(1.25)).toBe("1.25");
    expect(exact(0.0025)).toBe("0.0025");
    expect(exact(0.1 + 0.2)).toBe("0.3");
    const svg = renderMeasureChart({
      title: "t",
      description: "d",
      current: [full("a", 2.3), full("b", 1.9)],
      previous: null,
      format: (p) => String(p.value),
      axis: (v) => `${exact(v)} s`,
      open: -1,
    }).toString();
    expect(svg).toContain(
      '<div class="y-axis"><span>2.4 s</span><span>1.8 s</span><span>1.2 s</span><span>0.6 s</span><span>0</span></div>',
    );
    const small = renderMeasureChart({
      title: "t",
      description: "d",
      current: [full("a", 0.004)],
      previous: null,
      format: (p) => String(p.value),
      axis: (v) => `${exact(v)}%`,
      open: -1,
    }).toString();
    expect(small).toContain(
      "<span>0.004%</span><span>0.003%</span><span>0.002%</span><span>0.001%</span><span>0</span>",
    );
  });

  test("R158: without a preceding range there is no dashed line, and a gap keeps a full-height box", () => {
    const svg = draw([full("a", 10), full("b", null), full("c", 7)], null);
    expect(svg).not.toContain('class="then"');
    expect(svg).toContain('<rect class="gap"');
    expect(svg).toContain('height="260"');
  });

  test("R158: no marker is drawn, and the open bucket has no segment into it (amended by I6)", () => {
    const svg = draw([full("a", 5, { estimate: true }), full("b", 6), full("c", 7)], null, 2);
    expect(svg).not.toContain("marker");
    const now = /<path class="now" d="([^"]*)"/.exec(svg)?.[1] ?? "";
    expect(now.match(/[ML]/g)).toHaveLength(2);
  });

  test("R160: a bucket reads as its figure with the noun before its marks, and the same bucket before", () => {
    const show = (p: Point) =>
      p.value === null ? "no data" : `${p.value}${p.estimate ? " (estimate)" : ""}`;
    const words = { noun: "visits", same: "day" };
    const now = full("a", 12, { estimate: true });
    expect(readingLines(now, full("p", 9), true, show, words, false)).toEqual({
      now: "12 visits (estimate)",
      before: "9 the same day before",
    });
    expect(readingLines(now, full("p", 9), true, show, words, true).now).toBe(
      "12 visits (estimate, so far)",
    );
    expect(readingLines(full("a", 3), full("p", null), true, show, words, false)).toEqual({
      now: "3 visits",
      before: "No data for the same day before",
    });
    expect(readingLines(full("a", 3), undefined, false, show, words, false).before).toBe(
      "No preceding range",
    );
    // A figure that carries its own unit has no noun, and a gap says no more than "no data".
    expect(
      readingLines(full("a", 2), full("p", 1), true, show, { noun: "", same: "hour" }, false),
    ).toEqual({ now: "2", before: "1 the same hour before" });
    expect(readingLines(full("a", null), full("p", 1), true, show, words, false).now).toBe(
      "no data",
    );
  });

  test("R160: the figures table carries each row's reading for the script only when asked", () => {
    const rows = [full("a", 3), full("b", 4)];
    const before = [full("p", 1), full("q", null)];
    const plain = renderComparisonTable({
      caption: "c",
      period: "Day",
      measure: "Visits",
      current: rows,
      previous: before,
    }).toString();
    expect(plain).not.toContain("data-now");
    const read = renderComparisonTable({
      caption: "c",
      period: "Day",
      measure: "Visits",
      current: rows,
      previous: before,
      reading: { noun: "visits", same: "day" },
    }).toString();
    expect(read).toContain('<tr data-now="3 visits" data-before="1 the same day before">');
    expect(read).toContain(
      '<tr data-now="4 visits" data-before="No data for the same day before">',
    );
  });

  test("R157: a fall is the better change for loading speed and the not-found share", () => {
    const table = (fallIsBetter: boolean) =>
      renderComparisonTable({
        caption: "c",
        period: "Day",
        measure: "Speed",
        current: [full("a", 1)],
        previous: [full("p", 2)],
        fallIsBetter,
      }).toString();
    expect(table(true)).toContain('class="chg chg-pos"');
    expect(table(false)).toContain('class="chg chg-neg"');
  });
});

describe("the band before the first stored hour", () => {
  const stamp = (key: string, value: number | null, extra: Partial<Point> = {}): Point => ({
    key,
    label: key,
    value,
    estimate: false,
    partial: false,
    pending: false,
    ...extra,
  });
  const days = (values: readonly (number | null)[]) =>
    values.map((v, i) => stamp(`2026-06-${String(i + 1).padStart(2, "0")}`, v));
  const draw = (current: readonly Point[], extra: { storedFrom?: string | null } = {}) =>
    renderMeasureChart({
      title: "t",
      description: "d",
      current,
      previous: null,
      format: (p) => String(p.value),
      open: -1,
      ...extra,
    }).toString();

  test("R272: the buckets before the first stored one are one band with one label, and no box per bucket", () => {
    const svg = draw(days([null, null, null, null, 5, 6]), { storedFrom: "2026-06-05" });
    expect(svg.match(/<rect class="band"/g)).toHaveLength(1);
    expect(svg).not.toContain('<rect class="gap');
    // Four buckets of six: 4 x 166.67 units wide, from the left edge, full height.
    expect(svg).toContain(
      '<rect class="band" fill="none" x="0" y="0" width="666.67" height="260">',
    );
    expect(svg.match(/class="band-label"/g)).toHaveLength(1);
    expect(svg).toContain('<span class="band-label">No data before 5 Jun</span>');
    expect(svg).toContain('<foreignObject x="0" y="0" width="66.67%" height="100%">');
  });

  test("R272: without a stored day the label names the first bucket with a figure", () => {
    expect(draw(days([null, null, 4, 5]))).toContain("No data before 3 Jun");
  });

  test("R272: a gap after the first stored bucket keeps its own box, and there is no band without a leading gap", () => {
    const svg = draw(days([null, 3, null, 5]), { storedFrom: "2026-06-02" });
    expect(svg.match(/<rect class="band"/g)).toHaveLength(1);
    expect(svg.match(/<rect class="gap"/g)).toHaveLength(1);
    const none = draw(days([3, null, 5]));
    expect(none).not.toContain("band");
    expect(none.match(/<rect class="gap"/g)).toHaveLength(1);
  });

  test("R272: a range with no stored figure, or one that is not due yet after the gap, draws no band", () => {
    expect(draw(days([null, null, null]))).not.toContain("band");
    const pending = [...days([null, null]), stamp("2026-06-03", null, { pending: true })];
    expect(draw(pending)).not.toContain("band");
  });

  test("R272: the band reads as a band by its style, and its label moves above the plot where the band is narrower than it", () => {
    expect(CSS).toMatch(/rect\.band \{[^}]*fill: color-mix/);
    expect(CSS).toMatch(/@container \(width < 9\.5rem\) \{ \.band-label \{ position: absolute;/);
  });
});

describe("the hours axis", () => {
  const hours = (from: number, count: number): Point[] =>
    Array.from({ length: count }, (_, i) => {
      const at = new Date(Date.UTC(2026, 5, 14, from + i));
      const key = `${at.toISOString().slice(0, 13)}:00Z`;
      return { key, label: key, value: i, estimate: false, partial: false, pending: false };
    });
  const axis = (points: Point[], on = true) =>
    renderMeasureChart({
      title: "t",
      description: "d",
      current: points,
      previous: null,
      format: (p) => String(p.value),
      open: -1,
      ...(on ? { hours: true } : {}),
    }).toString();
  const labels = (svg: string) =>
    [
      ...(/<div class="x-axis[^>]*>(.*?)<\/div>/s.exec(svg)?.[1] ?? "").matchAll(
        /<time[^>]*>(.*?)<\/time>/g,
      ),
    ].map((m) => m[1]);

  test("R273: at 24 hours the axis shows the first hour with its date, midnight and the last hour", () => {
    const svg = axis(hours(12, 24));
    expect(labels(svg)).toEqual(["14 Jun, 12:00", "00:00", "11:00"]);
    // Midnight is the 13th of 24 buckets: 52 % of the plot.
    expect(svg).toContain('<span class="on-52"><time datetime="2026-06-15T00:00Z">00:00</time>');
  });

  test("R273: midnight sits at its own bucket, not at the middle", () => {
    const svg = axis(hours(5, 24));
    expect(labels(svg)).toEqual(["14 Jun, 05:00", "00:00", "04:00"]);
    expect(svg).toContain('class="on-81"');
  });

  test("R273: midnight is left out when it would repeat the first or last label", () => {
    expect(labels(axis(hours(0, 24)))).toEqual(["14 Jun, 00:00", "23:00"]);
  });

  test("R273: midnight is left out within two hours of either end, where its label would run into theirs", () => {
    expect(labels(axis(hours(22, 24)))).toEqual(["14 Jun, 22:00", "21:00"]);
    expect(labels(axis(hours(2, 24)))).toEqual(["14 Jun, 02:00", "01:00"]);
    expect(labels(axis(hours(21, 24)))).toEqual(["14 Jun, 21:00", "00:00", "20:00"]);
  });

  test("R273: other ranges keep the day-and-month axis", () => {
    const svg = axis(hours(12, 24), false);
    expect(svg).not.toContain("x-axis hours");
    expect(labels(svg)).toEqual(["14 Jun", "15 Jun", "15 Jun"]);
  });
});
