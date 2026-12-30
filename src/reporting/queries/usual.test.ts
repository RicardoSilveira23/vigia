import { describe, expect, test } from "bun:test";
import { dayNumber } from "../../store";
import { addDays, rangeAt } from "../dates";
import { mean, usualDays, usualMonths, usualWeek, wholeDays } from "./usual";

describe("which days say what is usual", () => {
  const TODAY = "2026-12-18"; // a Friday
  const whole = (from: string, to = "2026-12-17") => ({ from, to });

  test("R533: the day a site was added and the running day are not counted whole", () => {
    expect(wholeDays("2026-11-28", { day: TODAY, ended: 14 })).toEqual(whole("2026-11-29"));
  });

  test("R533: a day is set against the same weekday of the 56 days before it, itself left out", () => {
    const range = rangeAt("7d", TODAY);
    expect(usualDays("2026-12-14", range, whole("2020-01-01"))).toEqual([
      "2026-12-07",
      "2026-11-30",
      "2026-11-23",
      "2026-11-16",
      "2026-11-09",
      "2026-11-02",
      "2026-10-26",
      "2026-10-19",
    ]);
  });

  test("R533: with fewer than 2 such days, against the finished days of the range", () => {
    const range = rangeAt("7d", TODAY);
    // Two Mondays before the 14th were counted whole, then one: the days of the range take over.
    expect(usualDays("2026-12-14", range, whole("2026-11-30"))).toEqual([
      "2026-12-07",
      "2026-11-30",
    ]);
    const finished = ["12", "13", "14", "15", "16", "17"].map((d) => `2026-12-${d}`);
    expect(usualDays("2026-12-14", range, whole("2026-12-01"))).toEqual(finished);
    expect(usualDays(TODAY, range, whole("2026-12-16"))).toEqual(["2026-12-16", "2026-12-17"]);
    // Added yesterday: neither that day nor today is a finished day counted whole.
    expect(usualDays(TODAY, range, whole("2026-12-18"))).toEqual([]);
  });

  test("R533: a month is set against the finished months of the range that were counted whole", () => {
    const range = rangeAt("12m", TODAY);
    const keys = (from: string, to?: string) =>
      usualMonths(range, whole(from, to)).map((month) => month.key);
    expect(keys("2025-06-01")).toHaveLength(11);
    expect(keys("2026-09-01")).toEqual(["2026-09", "2026-10", "2026-11"]);
    expect(keys("2026-09-02")).toEqual(["2026-10", "2026-11"]);
    // The hour that holds midnight still runs: the month before has not ended.
    expect(keys("2026-09-02", "2026-11-29")).toEqual(["2026-10"]);
    expect(keys("2026-11-02")).toEqual([]);
  });

  test("R533: the mean of none is none, not 0", () => {
    expect(mean([])).toBeNull();
    expect(mean([0, 0])).toBe(0);
    expect(mean([1, 2, 6])).toBe(3);
  });

  test("R540a: a usual week is the mean of each weekday over the last 56 finished days", () => {
    // The visits of a day are its number in the week, 1 for a Monday, plus 7 on the oldest 7 days.
    const oldest = addDays("2026-12-17", -49);
    const visits = (day: string) => ((dayNumber(day) + 3) % 7) + 1 + (day <= oldest ? 7 : 0);
    expect(usualWeek(whole("2020-01-01"), visits)).toEqual({
      days: [1, 2, 3, 4, 5, 6, 7].map((n) => n + 7 / 8),
      weeks: 8,
    });
  });

  test("R540a: a week is left out without a weekday that has 3 days, or with one that has none", () => {
    const one = () => 1;
    // 15 whole days: Thursday 3 and 17 December and the 10th between them.
    expect(usualWeek(whole("2026-12-03"), one)).toEqual({ days: Array(7).fill(1), weeks: 3 });
    expect(usualWeek(whole("2026-12-04"), one)).toBeNull();
    expect(usualWeek(whole("2026-12-18"), one)).toBeNull();
  });

  test("R540a: a week without a visit on any day is left out", () => {
    expect(usualWeek(whole("2020-01-01"), () => 0)).toBeNull();
    const single = (day: string) => (day === "2026-12-14" ? 1 : 0);
    expect(usualWeek(whole("2020-01-01"), single)?.days).toEqual([1 / 8, 0, 0, 0, 0, 0, 0]);
  });
});
