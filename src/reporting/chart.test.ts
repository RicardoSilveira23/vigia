import { describe, expect, test } from "bun:test";
import { renderChart, renderTable } from "./chart";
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
    expect(table).toContain('<th scope="row">2024-01-03</th><td>no data</td>');
    expect(table).toContain('<th scope="row">2024-01-02</th><td>0</td>');
    expect(table).toContain("<td>~20 (estimate)</td>");
  });

  test("R43: an empty series still draws a valid chart", () => {
    expect(chart([])).toContain("</svg>");
  });
});
