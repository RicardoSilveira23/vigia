import { describe, expect, test } from "bun:test";
import { prng } from "../ingest/rules/test-gen";
import {
  addDays,
  addedDay,
  changePercent,
  EARLIEST_DAY,
  isRangeLength,
  maxBack,
  RANGE_LENGTHS,
  rangeAt,
  rangeBefore,
  todayIn,
} from "./dates";

const ZONES = ["UTC", "Europe/Lisbon", "America/New_York", "Asia/Kolkata", "Australia/Lord_Howe"];

describe("ranges", () => {
  test("R40: 7 days end today by default and step back one whole range", () => {
    const now = rangeAt("7d", "2026-12-20");
    expect(now).toMatchObject({ from: "2026-12-14", to: "2026-12-20", endsToday: true, back: 0 });
    expect(now.buckets.map((b) => b.key)).toEqual([
      "2026-12-14",
      "2026-12-15",
      "2026-12-16",
      "2026-12-17",
      "2026-12-18",
      "2026-12-19",
      "2026-12-20",
    ]);
    const earlier = rangeAt("7d", "2026-12-20", 1);
    expect(earlier).toMatchObject({ from: "2026-12-07", to: "2026-12-13", endsToday: false });
    expect(rangeBefore(now, "2026-12-20")).toEqual(earlier);
  });

  test("R40: 30 days cross month and leap-year edges", () => {
    expect(rangeAt("30d", "2026-03-05")).toMatchObject({ from: "2026-02-04", to: "2026-03-05" });
    expect(rangeAt("30d", "2028-03-01")).toMatchObject({ from: "2028-02-01", to: "2028-03-01" });
    expect(rangeAt("30d", "2026-01-10", 1)).toMatchObject({ from: "2025-11-12", to: "2025-12-11" });
  });

  test("R41: 12 months have one bar per calendar month, the running one ending today", () => {
    const now = rangeAt("12m", "2026-03-15");
    expect(now.buckets).toHaveLength(12);
    expect(now.buckets[0]).toEqual({ key: "2025-04", from: "2025-04-01", to: "2025-04-30" });
    expect(now.buckets[10]).toEqual({ key: "2026-02", from: "2026-02-01", to: "2026-02-28" });
    expect(now.buckets[11]).toEqual({ key: "2026-03", from: "2026-03-01", to: "2026-03-15" });
    expect(now).toMatchObject({ from: "2025-04-01", to: "2026-03-15", endsToday: true });
    const earlier = rangeAt("12m", "2026-03-15", 1);
    expect(earlier).toMatchObject({ from: "2024-04-01", to: "2025-03-31", endsToday: false });
    expect(earlier.buckets[10]?.to).toBe("2025-02-28");
    expect(rangeAt("12m", "2028-12-31").buckets[1]).toEqual({
      key: "2028-02",
      from: "2028-02-01",
      to: "2028-02-29",
    });
  });

  test("R40: back must be a whole number of ranges, 0 or more", () => {
    expect(() => rangeAt("7d", "2026-12-20", -1)).toThrow(RangeError);
    expect(() => rangeAt("7d", "2026-12-20", 0.5)).toThrow(RangeError);
    expect(() => rangeAt("7d", "2026-02-30")).toThrow(RangeError);
    expect(() => rangeAt("12m", "2026-02-30")).toThrow(RangeError);
    expect(() => rangeAt("30d", "2026-12-20", -1)).toThrow(
      "back must be a whole number of ranges, 0 or more",
    );
  });

  test("R41: 12-month keys keep four-digit years and months end on their last day", () => {
    const old = rangeAt("12m", "0999-06-15", 1);
    expect(old.buckets[0]).toEqual({ key: "0997-07", from: "0997-07-01", to: "0997-07-31" });
    expect(old.buckets[11]).toEqual({ key: "0998-06", from: "0998-06-01", to: "0998-06-30" });
    const january = rangeAt("12m", "2027-01-10", 1).buckets[11];
    expect(january).toEqual({ key: "2026-01", from: "2026-01-01", to: "2026-01-31" });
    expect(rangeAt("12m", "2027-01-10").buckets[10]).toEqual({
      key: "2026-12",
      from: "2026-12-01",
      to: "2026-12-31",
    });
  });

  test("R40: the lengths are 7 days, 30 days and 12 months", () => {
    expect([...RANGE_LENGTHS]).toEqual(["7d", "30d", "12m"]);
    expect(isRangeLength("30d")).toBe(true);
    expect(isRangeLength("1y")).toBe(false);
  });

  test("R40, R41: stepped ranges tile the calendar with no gap or overlap (property)", () => {
    const next = prng(40);
    for (let run = 0; run < 300; run += 1) {
      const zone = ZONES[Math.floor(next() * ZONES.length)] as string;
      // Any instant in 2024 to 2028, across every daylight-saving change in between.
      const now = Date.UTC(2024, 0, 1) + Math.floor(next() * 5 * 365 * 86_400_000);
      const today = todayIn(now, zone);
      for (const length of RANGE_LENGTHS) {
        const back = Math.floor(next() * 30);
        const range = rangeAt(length, today, back);
        const later = rangeAt(length, today, back + 1);
        expect(addDays(later.to, 1)).toBe(range.from);
        expect(range.to <= today).toBe(true);
        expect(range.endsToday).toBe(back === 0);
        if (back === 0) expect(range.to).toBe(today);
        expect(range.buckets[0]?.from).toBe(range.from);
        expect(range.buckets.at(-1)?.to).toBe(range.to);
        range.buckets.forEach((bucket, i) => {
          const prior = range.buckets[i - 1];
          if (prior !== undefined) expect(addDays(prior.to, 1)).toBe(bucket.from);
          expect(bucket.from <= bucket.to).toBe(true);
        });
        expect(range.buckets).toHaveLength(length === "7d" ? 7 : length === "30d" ? 30 : 12);
      }
    }
  });
});

describe("how far back", () => {
  test("R40, R42: the furthest back keeps its range and the one before from 1970 on (property)", () => {
    const next = prng(1970);
    for (let run = 0; run < 300; run += 1) {
      const today = addDays("1975-01-01", Math.floor(next() * 60_000));
      for (const length of RANGE_LENGTHS) {
        const last = maxBack(length, today);
        const range = rangeAt(length, today, last);
        expect(rangeBefore(range, today).from >= EARLIEST_DAY).toBe(true);
        expect(rangeAt(length, today, last + 2).from < EARLIEST_DAY).toBe(true);
      }
    }
  });

  test("R40: the bounds on 2026-12-18 and right after 1970", () => {
    expect(RANGE_LENGTHS.map((length) => maxBack(length, "2026-12-18"))).toEqual([2970, 691, 55]);
    expect(rangeBefore(rangeAt("12m", "2026-12-18", 55), "2026-12-18").from).toBe("1970-01-01");
    expect(rangeBefore(rangeAt("7d", "1970-01-14", 0), "1970-01-14").from).toBe("1970-01-01");
    expect(maxBack("7d", "1970-01-14")).toBe(0);
    expect(maxBack("7d", "1970-01-21")).toBe(1);
    expect(maxBack("30d", "1970-01-02")).toBe(0);
    expect(maxBack("12m", "1970-06-01")).toBe(0);
  });

  test("R41: months before the year 100 end on their own last day", () => {
    const old = rangeAt("12m", "0101-03-15", 1);
    expect(old.buckets[0]).toEqual({ key: "0099-04", from: "0099-04-01", to: "0099-04-30" });
    expect(old.buckets[10]).toEqual({ key: "0100-02", from: "0100-02-01", to: "0100-02-28" });
  });
});

describe("days in the instance's time zone", () => {
  test("R24: today follows the zone across the daylight-saving changes", () => {
    // Lisbon moves to summer time at 01:00 UTC on 2026-03-29.
    expect(todayIn(Date.UTC(2026, 2, 28, 23, 30), "Europe/Lisbon")).toBe("2026-03-28");
    expect(todayIn(Date.UTC(2026, 2, 29, 0, 30), "Europe/Lisbon")).toBe("2026-03-29");
    // In summer time midnight is 23:00 UTC the day before.
    expect(todayIn(Date.UTC(2026, 5, 30, 23, 30), "Europe/Lisbon")).toBe("2026-07-01");
    // New York leaves summer time at 06:00 UTC on 2026-11-01.
    expect(todayIn(Date.UTC(2026, 10, 1, 3, 59), "America/New_York")).toBe("2026-10-31");
    expect(todayIn(Date.UTC(2026, 10, 1, 4, 0), "America/New_York")).toBe("2026-11-01");
    expect(todayIn(Date.UTC(2026, 10, 2, 4, 30), "America/New_York")).toBe("2026-11-01");
    expect(todayIn(Date.UTC(2026, 10, 2, 5, 0), "America/New_York")).toBe("2026-11-02");
  });

  test("R43: a site's first counted day is the day it was added on, in the zone", () => {
    expect(addedDay(Date.UTC(2026, 5, 30, 23, 30), "UTC")).toBe("2026-06-30");
    expect(addedDay(Date.UTC(2026, 5, 30, 23, 30), "Europe/Lisbon")).toBe("2026-07-01");
  });
});

describe("change", () => {
  test("R42: the change is a whole percent, halves away from zero", () => {
    expect(changePercent(150, 100)).toBe(50);
    expect(changePercent(201, 200)).toBe(1);
    expect(changePercent(7, 8)).toBe(-13);
    expect(changePercent(200, 201)).toBe(0);
    expect(changePercent(0, 5)).toBe(-100);
    expect(changePercent(29, 200)).toBe(-86);
    expect(changePercent(5, 5)).toBe(0);
    expect(Object.is(changePercent(200, 201), -0)).toBe(false);
  });

  test("R42: no change when the range before holds no counted day or 0", () => {
    expect(changePercent(10, null)).toBeNull();
    expect(changePercent(10, 0)).toBeNull();
  });

  test("R42: the change is the exact percent rounded to the nearest whole (property)", () => {
    const next = prng(42);
    for (let run = 0; run < 2000; run += 1) {
      const previous = 1 + Math.floor(next() * 100_000);
      const current = Math.floor(next() * 200_000);
      const change = changePercent(current, previous) as number;
      expect(Number.isInteger(change)).toBe(true);
      const exact = ((current - previous) * 100) / previous;
      expect(Math.abs(change - exact)).toBeLessThanOrEqual(0.5 + 1e-9);
    }
  });
});
