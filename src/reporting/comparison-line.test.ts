import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { comparisonLevel, comparisonPath } from "./comparison-line";

const x = (i: number) => 10 + i * 20;
const y = (v: number) => 100 - v;

describe("the preceding range as one path", () => {
  test("R295: the path holds only M, L and the dot, with vertices at the bucket centres", () => {
    const { line: d } = comparisonPath([10, 40, 25, null, 5, 7, 7], x, y);
    expect(d).toBe("M10 90L30 60L50 75 M90 95L110 93L130 93");
    expect(d).not.toMatch(/[QCSTAZ]/);
    expect(d.match(/[A-Za-z]/g)?.every((c) => c === "M" || c === "L")).toBe(true);
  });

  test("R296: a bucket with no figure ends the stroke", () => {
    expect(comparisonPath([1, 2, null, 3, 4], x, y)).toEqual({
      line: "M10 99L30 98 M70 97L90 96",
      dots: "",
    });
  });

  test("R296: a run of one bucket is a dot, and nothing at all draws nothing", () => {
    expect(comparisonPath([null, 5, null, 1, 2, null, 3], x, y)).toEqual({
      line: "M70 99L90 98",
      dots: "M30 95h.01 M130 97h.01",
    });
    expect(comparisonPath([null, null], x, y)).toEqual({ line: "", dots: "" });
    expect(comparisonPath([], x, y)).toEqual({ line: "", dots: "" });
  });

  test("R297: both charts draw the preceding range with the shared function", () => {
    for (const file of ["chart.ts", "path-view.ts"]) {
      const source = readFileSync(new URL(`./${file}`, import.meta.url), "utf8");
      expect(source).toContain('from "./comparison-line"');
      expect(source).toContain("comparisonPath(");
    }
  });
});

describe("the level of the dashed line", () => {
  test("R341: the level is the mean per bucket of the period before, a bucket with no figure left out", () => {
    expect(comparisonLevel([10, 20, 60])).toBe(30);
    expect(comparisonLevel([10, null, 30])).toBe(20);
    expect(comparisonLevel([0, 0, 6])).toBe(2);
  });

  test("R341: without earlier figures there is no level and so no line", () => {
    expect(comparisonLevel([])).toBeNull();
    expect(comparisonLevel([null, null])).toBeNull();
  });
});
