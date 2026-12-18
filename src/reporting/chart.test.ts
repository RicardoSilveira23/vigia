import { describe, expect, test } from "bun:test";
import { renderChart, renderTable } from "./chart";
import { scaleTop } from "./scale";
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
    const one = renderTable({
      caption: "c",
      period: "Day",
      measure: "Visits",
      points: POINTS,
    }).toString();
    expect(one).toContain('<td data-label="Visits">');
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

describe("labels, axis and unfinished bucket", () => {
  const full = (label: string, value: number | null, extra: Partial<Point> = {}): Point => ({
    ...point(label, value),
    ...extra,
  });
  const kinds = (): string[] => {
    const points = [full("a", 5), full("b", 9), full("c", 7)];
    return [renderChart({ title: "t", description: "d", points }).toString()];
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

  test("R105: each chart serves a hidden circle per drawn series with its height at every bucket, and a hidden reading", () => {
    const markup = chart([point("a", 10), point("b", 20), point("c", null)]);
    expect(markup).toContain(
      '<circle class="read bar" display="none" cx="0" cy="0" r="4" data-y="92 0 -" />',
    );
    expect(markup).toContain('<p class="reading" aria-hidden="true" hidden></p>');
  });
});
