import { describe, expect, test } from "bun:test";
import {
  bucketKeys,
  buildPoints,
  changeText,
  formatNumber,
  formatPoint,
  formatValue,
  type Point,
} from "./series";

const DAYS = { start: new Date("2024-01-01T00:00:00Z"), end: new Date("2024-01-04T00:00:00Z") };

describe("series", () => {
  test("R31: bucket keys run hour by hour, day by day and month by month", () => {
    const hours = { start: DAYS.start, end: new Date("2024-01-01T03:00:00Z") };
    expect(bucketKeys(hours, "hour")).toEqual([
      "2024-01-01T00:00:00Z",
      "2024-01-01T01:00:00Z",
      "2024-01-01T02:00:00Z",
    ]);
    expect(bucketKeys(DAYS, "day")).toEqual(["2024-01-01", "2024-01-02", "2024-01-03"]);
    const months = {
      start: new Date("2023-11-20T00:00:00Z"),
      end: new Date("2024-02-01T00:00:00Z"),
    };
    expect(bucketKeys(months, "month")).toEqual(["2023-11", "2023-12", "2024-01"]);
  });

  test("R39: a bucket with no stored row is null, not zero; a stored zero stays zero", () => {
    const stored = new Map([
      ["2024-01-01", 0],
      ["2024-01-03", 5],
    ]);
    expect(buildPoints(DAYS, "day", stored, new Set()).map((p) => p.value)).toEqual([0, null, 5]);
    expect(formatValue(null, false)).toBe("no data");
    expect(formatValue(0, false)).toBe("0");
  });

  test("R41: a day with a sampled row marks its day, its hours and its month as estimates", () => {
    const sampled = new Set(["2024-01-02"]);
    const flags = (span: typeof DAYS, resolution: "hour" | "day" | "month") =>
      buildPoints(span, resolution, new Map(), sampled).map((p) => p.estimate);
    expect(flags(DAYS, "day")).toEqual([false, true, false]);
    const hours = {
      start: new Date("2024-01-02T22:00:00Z"),
      end: new Date("2024-01-03T01:00:00Z"),
    };
    expect(flags(hours, "hour")).toEqual([true, true, false]);
    const months = {
      start: new Date("2023-12-01T00:00:00Z"),
      end: new Date("2024-02-01T00:00:00Z"),
    };
    expect(flags(months, "month")).toEqual([false, true]);
    expect(formatValue(1234, true)).toBe("~1,234 (estimate)");
  });

  test("R39: a bucket with fewer stored hours than are due is partial; one with none due is pending", () => {
    const span = { start: new Date("2024-01-01T00:00:00Z"), end: new Date("2024-01-04T00:00:00Z") };
    const due = new Date("2024-01-03T12:00:00Z");
    const values = new Map([
      ["2024-01-01", 10],
      ["2024-01-02", 11],
      ["2024-01-03", 12],
    ]);
    const hours = new Map([
      ["2024-01-01", 24],
      ["2024-01-02", 23],
      ["2024-01-03", 12],
    ]);
    const points = buildPoints(span, "day", values, new Set(), hours, due);
    expect(points.map((p) => p.partial)).toEqual([false, true, false]);
    const none = buildPoints(
      span,
      "day",
      new Map(),
      new Set(),
      new Map(),
      new Date("2024-01-02T06:00:00Z"),
    );
    expect(none.map((p) => [p.pending, p.value])).toEqual([
      [false, null],
      [false, null],
      [true, null],
    ]);
    expect(formatPoint(points[1] as Point)).toBe("11 (incomplete)");
    expect(formatPoint(none[2] as Point)).toBe("not yet collected");
    expect(formatValue(5, true, true)).toBe("~5 (estimate, incomplete)");
  });

  test("R29: an incomplete preceding range gives words, not a percentage", () => {
    expect(changeText(5, 10, true)).toBe("incomplete data");
    expect(changeText(5, null, true)).toBe("no earlier figures");
  });

  test("R339: the change is a percentage; no earlier figures and a zero base have their own words", () => {
    expect(changeText(150, 100)).toBe("+50.0%");
    expect(changeText(75, 100)).toBe("-25.0%");
    expect(changeText(100, 100)).toBe("0.0%");
    expect(changeText(5, null)).toBe("no earlier figures");
    expect(changeText(5, 0)).toBe("n/a");
    expect(changeText(null, 10)).toBe("no data");
  });

  test("R43: numbers are grouped the same way in every locale", () => {
    expect([0, 999, 1000, 1234567].map(formatNumber)).toEqual(["0", "999", "1,000", "1,234,567"]);
  });
});

describe("partial edge months", () => {
  test("R39: a month cut by the range start or end is partial, a whole month between is not", () => {
    const span = { start: new Date("2024-01-10T00:00:00Z"), end: new Date("2024-03-05T00:00:00Z") };
    const stored = new Map([
      ["2024-01", 1],
      ["2024-02", 2],
      ["2024-03", 3],
    ]);
    expect(buildPoints(span, "month", stored, new Set()).map((p) => p.partial)).toEqual([
      true,
      false,
      true,
    ]);
  });
});
