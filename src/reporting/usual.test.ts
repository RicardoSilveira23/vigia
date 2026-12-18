import { describe, expect, test } from "bun:test";
import { DAY_MS } from "../collection/window";
import { forAll } from "../test-props";
import { bucketKeys } from "./series";
import {
  type Bucket,
  bucketClass,
  changeOverUsual,
  MIN_SAME,
  meanOf,
  usualOf,
  usualSpan,
} from "./usual";

const day = (iso: string) => new Date(`${iso}T00:00:00Z`);

describe("the usual of a bucket", () => {
  test("R340: the same weekday, hour or month is one kind", () => {
    // 2024-01-15 is a Monday.
    expect(bucketClass("2024-01-15", "day")).toBe("1");
    expect(bucketClass("2024-01-22", "day")).toBe("1");
    expect(bucketClass("2024-01-21", "day")).toBe("0");
    expect(bucketClass("2024-01-15T07:00:00Z", "hour")).toBe("07");
    expect(bucketClass("2023-03", "month")).toBe("03");
  });

  test("R340: the usual is the mean of the same weekday among the whole buckets of the period before", () => {
    const history: Bucket[] = [
      { key: "2024-01-01", value: 10 }, // Monday
      { key: "2024-01-02", value: 999 }, // Tuesday
      { key: "2024-01-08", value: 20 }, // Monday
      { key: "2024-01-09", value: null }, // a Tuesday with no figure
      { key: "2024-01-15", value: 60 }, // Monday
    ];
    expect(usualOf("2024-01-22", "day", history)).toBe(30);
    // Tuesdays: one figure only, under the least.
    expect(MIN_SAME).toBe(2);
    expect(usualOf("2024-01-23", "day", history)).toBeNull();
    expect(usualOf("2024-01-23", "day", history, 1)).toBe(999);
  });

  test("R340: with fewer than 2 such buckets there is no usual and no change", () => {
    expect(usualOf("2024-01-22", "day", [])).toBeNull();
    expect(usualOf("2024-01-22", "day", [{ key: "2024-01-01", value: 5 }])).toBeNull();
    expect(changeOverUsual(10, null)).toBeNull();
    expect(changeOverUsual(10, 0)).toBeNull();
    expect(changeOverUsual(15, 10)).toBe(50);
    expect(changeOverUsual(5, 10)).toBe(-50);
  });

  test("R340: hours take the same hour of the day, and months the same month", () => {
    const hours: Bucket[] = [
      { key: "2024-01-01T03:00:00Z", value: 4 },
      { key: "2024-01-02T03:00:00Z", value: 8 },
      { key: "2024-01-02T04:00:00Z", value: 100 },
    ];
    expect(usualOf("2024-01-03T03:00:00Z", "hour", hours)).toBe(6);
    const months: Bucket[] = [
      { key: "2022-06", value: 10 },
      { key: "2023-06", value: 30 },
    ];
    expect(usualOf("2024-06", "month", months)).toBe(20);
  });

  test("R340: a period before of 28 days or more is the source; a shorter one gives way to the 28 days before the shown period", () => {
    const long = { start: day("2024-01-01"), end: day("2024-01-31") };
    expect(usualSpan({ start: day("2024-01-31"), end: day("2024-03-01"), previous: long })).toEqual(
      long,
    );
    const short = { start: day("2024-01-24"), end: day("2024-01-31") };
    expect(
      usualSpan({ start: day("2024-01-31"), end: day("2024-02-07"), previous: short }),
    ).toEqual({ start: day("2024-01-03"), end: day("2024-01-31") });
    expect(
      usualSpan({ start: day("2024-01-31"), end: day("2024-02-07"), previous: null }),
    ).toBeNull();
  });

  test("R340: the usual lies between the least and the greatest of its figures, and a constant series is its own usual", () => {
    forAll(
      41,
      300,
      (r) => ({
        start: r.int(0, 3000),
        length: r.int(14, 120),
        values: Array.from({ length: 120 }, () => r.int(0, 1000)),
        constant: r.bool(0.3),
      }),
      ({ start, length, values, constant }) => {
        const from = new Date(Date.UTC(2015, 0, 1) + start * DAY_MS);
        const keys = bucketKeys(
          { start: from, end: new Date(from.getTime() + length * DAY_MS) },
          "day",
        );
        const history = keys.map((key, i) => ({ key, value: constant ? 7 : (values[i] ?? 0) }));
        const next = new Date(from.getTime() + length * DAY_MS).toISOString().slice(0, 10);
        const usual = usualOf(next, "day", history);
        // 14 days or more always hold two of each weekday.
        expect(usual).not.toBeNull();
        if (usual === null) return;
        const same = history.filter((h) => bucketClass(h.key, "day") === bucketClass(next, "day"));
        const figures = same.map((h) => h.value ?? 0);
        expect(usual).toBeGreaterThanOrEqual(Math.min(...figures));
        expect(usual).toBeLessThanOrEqual(Math.max(...figures));
        if (constant) expect(usual).toBe(7);
        expect(meanOf(figures)).toBe(usual);
      },
    );
  });
});
