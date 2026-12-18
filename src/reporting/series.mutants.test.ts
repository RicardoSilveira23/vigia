// Tests written to kill the mutants StrykerJS left alive in series.ts (issue 175).
// Equivalent mutants (no observable difference), by line of series.ts:
// - 167 ConditionalExpression/LogicalOperator on `expected !== undefined && stored !== undefined`
//   (-> true, `||`, or either side -> true): when
//   either is undefined the comparison `stored < expected` is false, so partial is unchanged.
// - 319 EqualityOperator `value > 0` -> `value >= 0`: a value of exactly 0 gives the text "0.0"
//   and returns before the sign is chosen.
import { describe, expect, test } from "bun:test";
import {
  bucketKeys,
  buildPoints,
  changeText,
  changeValue,
  expectedHours,
  finishedCount,
  formatPoint,
  formatPointWith,
  formatValue,
  formatValueHtml,
  INCOMPLETE_CLASS,
  INCOMPLETE_ICON_ONLY,
  INCOMPLETE_MARK,
  keyLength,
  labelOf,
  markChange,
  markedHtml,
  type Paired,
  type Point,
  pairedChange,
  spansYears,
} from "./series";

const point = (over: Partial<Point>): Point => ({
  key: "2024-01-01",
  label: "Mon 1 Jan",
  value: 5,
  estimate: false,
  partial: false,
  pending: false,
  ...over,
});

describe("series marks", () => {
  test("R39: the incomplete mark names its class, its icon and its words", () => {
    expect(INCOMPLETE_CLASS).toBe("mark-incomplete");
    const mark = INCOMPLETE_MARK.toString();
    expect(mark).toContain('class="mark-incomplete"');
    expect(mark).toContain('title="Incomplete: some hours or days were not collected"');
    expect(mark).toContain("<svg");
    expect(mark).toContain('<span class="visually-hidden"> (incomplete)</span>');
    const icon = INCOMPLETE_ICON_ONLY.toString();
    expect(icon).toContain('class="mark-incomplete"');
    expect(icon).toContain('aria-hidden="true"');
    expect(icon).toContain("<svg");
    expect(icon).not.toContain("visually-hidden");
  });

  test("R41: markedHtml writes the estimate as words and the incomplete mark as the icon", () => {
    expect(markedHtml("12", false, false).toString()).toBe("12");
    expect(markedHtml("12", true, false).toString()).toBe("~12 (estimate)");
    expect(markedHtml("12", false, true).toString()).toBe(`12${INCOMPLETE_MARK}`);
    expect(markedHtml("12", true, true).toString()).toBe(`~12 (estimate)${INCOMPLETE_MARK}`);
  });

  test("R39: formatValueHtml says no data for a gap and marks a figure", () => {
    expect(formatValueHtml(null, false).toString()).toBe("no data");
    expect(formatValueHtml(null, true, true).toString()).toBe("no data");
    expect(formatValueHtml(1234, false).toString()).toBe("1,234");
    expect(formatValueHtml(1234, true).toString()).toBe("~1,234 (estimate)");
    expect(formatValueHtml(1234, false, true).toString()).toBe(`1,234${INCOMPLETE_MARK}`);
  });

  test("R39: a point reads unlisted, not yet collected or no data before any figure", () => {
    const text = (v: number) => `${v}!`;
    expect(formatPointWith(point({ pending: true, unlisted: true }), text)).toBe(
      "not yet collected",
    );
    expect(formatPointWith(point({ unlisted: true, value: null }), text)).toBe("not listed");
    expect(formatPointWith(point({ value: null }), text)).toBe("no data");
    expect(formatPointWith(point({ unlisted: false, value: 0 }), text)).toBe("0!");
    expect(formatPointWith(point({ estimate: true, partial: true }), text)).toBe(
      "~5! (estimate, incomplete)",
    );
    expect(formatPoint(point({ unlisted: true, value: null }))).toBe("not listed");
    expect(formatPoint(point({ unlisted: true, pending: true }))).toBe("not listed");
    expect(formatPoint(point({ unlisted: false }))).toBe("5");
    expect(formatPoint(point({ pending: true, value: null }))).toBe("not yet collected");
    expect(formatValue(7, false, true)).toBe("7 (incomplete)");
  });
});

describe("series buckets", () => {
  test("R31: a bucket key has a fixed length per resolution", () => {
    expect(keyLength("hour")).toBe(20);
    expect(keyLength("day")).toBe(10);
    expect(keyLength("month")).toBe(7);
  });

  test("R140: a bucket is written as a reader writes it, with the year on request", () => {
    expect(labelOf("2026-11-11T18:00:00Z", "hour")).toBe("Wed 11 Nov, 18:00");
    expect(labelOf("2026-11-11T18:00:00Z", "hour", true)).toBe("Wed 11 Nov 2026, 18:00");
    expect(labelOf("2026-11-11", "day")).toBe("Wed 11 Nov");
    expect(labelOf("2026-11-11", "day", true)).toBe("Wed 11 Nov 2026");
    expect(labelOf("2026-11", "month")).toBe("Nov 2026");
    expect(labelOf("2026-11", "month", true)).toBe("Nov 2026");
  });

  test("R140: the year is written when the buckets reach into more than one year", () => {
    const within = {
      start: new Date("2023-12-30T00:00:00Z"),
      end: new Date("2024-01-01T00:00:00Z"),
    };
    expect(spansYears(within)).toBe(false);
    expect(spansYears({ ...within, end: new Date("2024-01-01T00:00:01Z") })).toBe(true);
    const same = { start: new Date("2024-02-01T00:00:00Z"), end: new Date("2024-03-01T00:00:00Z") };
    expect(spansYears(same)).toBe(false);
    const points = buildPoints(
      { start: new Date("2023-12-31T00:00:00Z"), end: new Date("2024-01-02T00:00:00Z") },
      "day",
      new Map(),
      new Set(),
    );
    expect(points.map((p) => [p.label, p.tick])).toEqual([
      ["Sun 31 Dec 2023", "Sun 31 Dec"],
      ["Mon 1 Jan 2024", "Mon 1 Jan"],
    ]);
  });

  test("R31: month keys pad the year to four digits and the month to two", () => {
    const span = {
      start: new Date("0999-11-15T00:00:00Z"),
      end: new Date("1000-02-01T00:00:00Z"),
    };
    expect(bucketKeys(span, "month")).toEqual(["0999-11", "0999-12", "1000-01"]);
  });

  test("R39: the hours a bucket should hold are cut by the bounds and never negative", () => {
    const from = new Date("2024-01-01T00:00:00Z");
    const to = new Date("2024-03-01T00:00:00Z");
    expect(expectedHours("2024-01-01T05:00:00Z", "hour", from, to)).toBe(1);
    expect(expectedHours("2024-01-02", "day", from, to)).toBe(24);
    expect(expectedHours("2024-01", "month", from, to)).toBe(744);
    expect(expectedHours("2024-02", "month", from, to)).toBe(696);
    expect(expectedHours("2024-02", "month", new Date("2024-02-10T00:00:00Z"), to)).toBe(480);
    expect(expectedHours("2024-02", "month", from, new Date("2024-02-02T00:00:00Z"))).toBe(24);
    expect(expectedHours("2024-01-01T05:00:00Z", "hour", from, from)).toBe(0);
    expect(expectedHours("2024-01-02", "day", to, from)).toBe(0);
  });

  test("R39: a month that starts or ends exactly on the range edge is whole, not cut", () => {
    const span = { start: new Date("2024-02-01T00:00:00Z"), end: new Date("2024-04-01T00:00:00Z") };
    const stored = new Map([
      ["2024-02", 1],
      ["2024-03", 2],
    ]);
    const points = buildPoints(span, "month", stored, new Set());
    expect(points.map((p) => p.partial)).toEqual([false, false]);
  });

  test("R39: a bucket is partial only when it has a figure and fewer stored hours than are due", () => {
    const span = { start: new Date("2024-01-01T00:00:00Z"), end: new Date("2024-01-04T00:00:00Z") };
    const due = new Date("2024-01-04T00:00:00Z");
    const values = new Map([
      ["2024-01-01", 1],
      ["2024-01-02", 2],
    ]);
    // 01-01: no stored-hours entry; 01-02: all hours; 01-03: no figure and no hours.
    const hours = new Map([["2024-01-02", 24]]);
    expect(buildPoints(span, "day", values, new Set(), hours, due).map((p) => p.partial)).toEqual([
      false,
      false,
      false,
    ]);
    // Without a stored-hours map nothing is partial, whatever the due end.
    expect(
      buildPoints(span, "day", values, new Set(), undefined, due).map((p) => p.partial),
    ).toEqual([false, false, false]);
    // A cut month with no figure is not partial.
    const months = buildPoints(
      { start: new Date("2024-01-10T00:00:00Z"), end: new Date("2024-02-10T00:00:00Z") },
      "month",
      new Map([["2024-02", 3]]),
      new Set(),
    );
    expect(months.map((p) => [p.value, p.partial])).toEqual([
      [null, false],
      [3, true],
    ]);
  });

  test("R39: a bucket is pending only without a figure and without hours due; no stored-hours map means no pending", () => {
    const span = { start: new Date("2024-01-01T00:00:00Z"), end: new Date("2024-01-04T00:00:00Z") };
    const due = new Date("2024-01-02T06:00:00Z");
    const values = new Map([["2024-01-03", 9]]);
    expect(
      buildPoints(span, "day", values, new Set(), new Map(), due).map((p) => p.pending),
    ).toEqual([false, false, false]);
    expect(
      buildPoints(span, "day", new Map(), new Set(), undefined, due).map((p) => p.pending),
    ).toEqual([false, false, false]);
    expect(
      buildPoints(span, "day", new Map(), new Set(), new Map(), due).map((p) => p.pending),
    ).toEqual([false, false, true]);
  });

  test("R39: the finished buckets are the ones before the first with hours still to come", () => {
    const range = {
      start: new Date("2024-01-01T00:00:00Z"),
      end: new Date("2024-01-04T00:00:00Z"),
      resolution: "day" as const,
    };
    const points = buildPoints(range, "day", new Map(), new Set());
    expect(finishedCount(points, range, new Date("2024-01-02T12:00:00Z"))).toBe(1);
    expect(finishedCount(points, range, new Date("2024-01-02T00:00:00Z"))).toBe(1);
    expect(finishedCount(points, range, new Date("2024-01-01T00:00:00Z"))).toBe(0);
    expect(finishedCount(points, range, new Date("2024-01-04T00:00:00Z"))).toBe(3);
    expect(finishedCount(points, range, new Date("2024-02-01T00:00:00Z"))).toBe(3);
    expect(finishedCount([], range, range.end)).toBe(0);
  });
});

describe("series change", () => {
  const sums = (n: number) => ({ visits: n, pageViews: n * 2, requests: n * 3, bytes: n * 4 });
  const paired = (pairs: number, dueUnits: number): Paired => ({
    dueUnits,
    pairs,
    current: sums(30),
    previous: sums(20),
  });

  test("R339: paired change says no earlier figures first, then no data, then incomplete data", () => {
    expect(pairedChange(paired(4, 4), "visits", true, false)).toEqual({
      text: "no earlier figures",
      value: "no earlier figures",
      partial: false,
    });
    expect(pairedChange(paired(4, 4), "visits", false, false).text).toBe("no earlier figures");
    expect(pairedChange(paired(4, 4), "visits", false, true)).toEqual({
      text: "no data",
      value: "no data",
      partial: false,
    });
    expect(pairedChange(paired(0, 4), "visits", true, true)).toEqual({
      text: "incomplete data",
      value: "incomplete data",
      partial: false,
    });
    expect(pairedChange(paired(1, 4), "visits", true, true).text).toBe("incomplete data");
    expect(pairedChange(paired(0, 0), "visits", true, true).text).toBe("incomplete data");
  });

  test("R29: paired change with half of the due units or more gives a percentage, partial when any is missing", () => {
    expect(pairedChange(paired(2, 4), "visits", true, true)).toEqual({
      text: "+50.0%",
      value: 50,
      partial: true,
    });
    expect(pairedChange(paired(4, 4), "bytes", true, true)).toEqual({
      text: "+50.0%",
      value: 50,
      partial: false,
    });
    expect(pairedChange(paired(3, 4), "pageViews", true, true).partial).toBe(true);
  });

  test("R29, R41: a percentage carries the marks, words do not", () => {
    expect(markChange("+5.0%", true, false)).toBe("~+5.0% (estimate)");
    expect(markChange("-5.0%", false, true)).toBe("-5.0% (incomplete)");
    expect(markChange("0.0%", true, true)).toBe("~0.0% (estimate, incomplete)");
    expect(markChange("12%", true, false)).toBe("~12% (estimate)");
    expect(markChange("n/a", true, true)).toBe("n/a");
    expect(markChange("no data", true, true)).toBe("no data");
    expect(markChange("incomplete data", false, true)).toBe("incomplete data");
    expect(markChange("about 5%", true, true)).toBe("about 5%");
    expect(markChange("+x", true, true)).toBe("+x");
    expect(markChange("++5%", true, true)).toBe("++5%");
  });

  test("R339: the change value is the unrounded percentage or the words, in order", () => {
    expect(changeValue(150, 100)).toBe(50);
    expect(changeValue(5, null)).toBe("no earlier figures");
    expect(changeValue(null, null, true)).toBe("no earlier figures");
    expect(changeValue(5, 10, true)).toBe("incomplete data");
    expect(changeValue(null, 0)).toBe("n/a");
    expect(changeValue(null, 10)).toBe("no data");
    expect(changeValue(0, 10)).toBe(-100);
  });

  test("R29: a change that rounds to nothing reads 0.0% without a sign", () => {
    expect(changeText(100.04, 100)).toBe("0.0%");
    expect(changeText(99.96, 100)).toBe("0.0%");
    expect(changeText(100.1, 100)).toBe("+0.1%");
    expect(changeText(99.9, 100)).toBe("-0.1%");
  });
});
