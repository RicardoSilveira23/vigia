import { describe, expect, test } from "bun:test";
import { renderChart } from "./chart";
import type { Point } from "./series";
import { formatBytes, median, metricRefused } from "./speed";

const SITE = "example.com";

describe("Speed units and notes", () => {
  test("R37: unit formatting uses decimal units at the boundaries", () => {
    expect(formatBytes(0)).toBe("0 B");
    expect(formatBytes(999)).toBe("999 B");
    expect(formatBytes(1000)).toBe("1 kB");
    expect(formatBytes(1500)).toBe("1.5 kB");
    expect(formatBytes(999_999)).toBe("1 MB");
    expect(formatBytes(1_500_000)).toBe("1.5 MB");
    expect(formatBytes(999_000_000)).toBe("999 MB");
    expect(formatBytes(1_000_000_000)).toBe("1 GB");
    expect(formatBytes(2_500_000_000)).toBe("2.5 GB");
    expect(formatBytes(1_234_000_000_000)).toBe("1234 GB");
    expect(median([3, 1, 2])).toBe(2);
    expect(median([4, 1, 2, 3])).toBe(2.5);
    expect(median([])).toBeNull();
  });

  test("R42: run notes name a refused metric for one site or for all", () => {
    const notes = `${SITE}: LCP, INP, CLS unavailable (x); blog.${SITE}: unavailable (y); page load time unavailable: z`;
    expect(metricRefused(notes, SITE, "LCP")).toBe(true);
    expect(metricRefused(notes, SITE, "CLS")).toBe(true);
    expect(metricRefused(notes, SITE, "page load time")).toBe(true);
    expect(metricRefused(`${SITE}: LCP unavailable (x)`, SITE, "INP")).toBe(false);
    expect(metricRefused(notes, `blog.${SITE}`, "LCP")).toBe(true);
    expect(metricRefused(`${SITE}: LCP unavailable (x)`, `blog.${SITE}`, "LCP")).toBe(false);
    expect(metricRefused(null, SITE, "LCP")).toBe(false);
  });

  test("R37: the threshold label stays inside the chart when no bar reaches the threshold", () => {
    const point = (i: number, value: number): Point => ({
      key: `2024-01-0${i}`,
      label: `2024-01-0${i}`,
      value,
      estimate: false,
      partial: false,
      pending: false,
    });
    const svg = renderChart({
      title: "t",
      description: "d",
      points: [point(1, 1), point(2, 2), point(3, 3)],
      threshold: { value: 10, label: "good: 10" },
    }).toString();
    // R102: the label is text over the plot, at the line's height in whole percents; it sits above the line.
    const label = /<span class="threshold-label at-(\d+)">good: 10<\/span>/.exec(svg);
    const line = /<line class="threshold"[^>]* y1="([\d.]+)"/.exec(svg);
    expect(label).not.toBeNull();
    expect(line).not.toBeNull();
    const [labelAt, lineY] = [Number(label?.[1]), Number(line?.[1])];
    expect(lineY).toBeGreaterThan(8);
    expect(labelAt).toBe(Math.round((lineY / 184) * 100));
    // Like with like, in CSS px: at a plot 600 px wide (a 1280 px page) a viewBox unit is 600/640 px, and
    // the 16 px label sits above the line, so the line is at least 16 px down the plot.
    expect(lineY * (600 / 640)).toBeGreaterThanOrEqual(16);
    const heights = [...svg.matchAll(/<rect class="bar"[^>]* height="([\d.]+)"/g)].map((m) =>
      Number(m[1]),
    );
    expect(heights.length).toBe(3);
    expect(Math.max(...heights)).toBeLessThan(184 * (3 / 12) + 0.1);
  });
});
