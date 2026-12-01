import { describe, expect, test } from "bun:test";
import { percentages, toShares } from "./shares";
import { deviceWord } from "./terms";

describe("shares", () => {
  test("R163: whole percentages add up to 100 by the largest remainder", () => {
    expect(percentages([1, 1, 1])).toEqual([34, 33, 33]);
    expect(percentages([50, 30, 20])).toEqual([50, 30, 20]);
    expect(percentages([6, 3, 3])).toEqual([50, 25, 25]);
    for (const counts of [
      [7, 11, 13, 17],
      [1, 2, 3, 4, 5, 6],
      [999, 1, 1],
    ]) {
      expect(percentages(counts).reduce((a, b) => a + b, 0)).toBe(100);
    }
  });

  test("R163: counts that add up to nothing give zeros", () => {
    expect(percentages([0, 0])).toEqual([0, 0]);
    expect(percentages([])).toEqual([]);
  });

  test("R163: browsers beyond the fourth fold into Other, which comes last", () => {
    const shares = toShares([
      { label: "Opera", n: 20 },
      { label: "Chrome", n: 400 },
      { label: "Safari", n: 250 },
      { label: "Firefox", n: 120 },
      { label: "Edge", n: 90 },
      { label: "Samsung Internet", n: 40 },
      { label: "Other", n: 10 },
    ]);
    expect(shares.map((s) => [s.label, s.pct])).toEqual([
      ["Chrome", 43],
      ["Safari", 27],
      ["Firefox", 13],
      ["Edge", 10],
      ["Other", 7],
    ]);
    expect(shares.reduce((a, s) => a + s.pct, 0)).toBe(100);
  });

  test("R163: the same label is added together and a part that rounds to 0% is left out", () => {
    const shares = toShares([
      { label: "Other", n: 1 },
      { label: "Other", n: 1 },
      { label: "Desktop", n: 998 },
    ]);
    expect(shares.map((s) => s.label)).toEqual(["Desktop"]);
    expect(shares[0]?.pct).toBe(100);
  });

  test("R163: device classes read as words; a value with no entry shows as stored", () => {
    expect(["desktop", "mobile", "tablet", "unknown", "(none)"].map(deviceWord)).toEqual([
      "Desktop",
      "Phone",
      "Tablet",
      "Other",
      "Other",
    ]);
    expect(deviceWord("smart-tv")).toBe("smart-tv");
    expect(deviceWord("toString")).toBe("toString");
  });
});
