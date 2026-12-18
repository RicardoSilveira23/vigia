import { describe, expect, test } from "bun:test";
import { DAY_MS } from "../collection/window";
import { chartResolution, isCount } from "./measures";
import { type ResolvedRange, resolutionForDays } from "./range";

/** A range of `days` whole days ending on 2024-01-15, as the range rules resolve it. */
function range(days: number): ResolvedRange {
  const end = new Date("2024-01-15T00:00:00Z");
  return {
    start: new Date(end.getTime() - days * DAY_MS),
    end,
    resolution: resolutionForDays(days),
    previous: null,
    unfinished: null,
    drawn: { start: new Date(end.getTime() - days * DAY_MS), end },
  };
}

describe("buckets of the Traffic chart", () => {
  test("R343: a count is bars per hour at 24 hours, per day up to 90 days and per month beyond", () => {
    expect(isCount("visits")).toBe(true);
    expect(isCount("views")).toBe(true);
    expect(isCount("speed")).toBe(false);
    expect(isCount("notfound")).toBe(false);
    for (const measure of ["visits", "views"] as const) {
      expect(chartResolution(range(1), measure)).toBe("hour");
      for (const days of [2, 7, 30, 31, 90])
        expect(chartResolution(range(days), measure)).toBe("day");
      for (const days of [91, 365]) expect(chartResolution(range(days), measure)).toBe("month");
    }
  });

  test("R343: loading speed and the not-found share are stored per day: days, or months past 90 days, never hours", () => {
    for (const measure of ["speed", "notfound"] as const) {
      for (const days of [1, 7, 30, 90]) expect(chartResolution(range(days), measure)).toBe("day");
      expect(chartResolution(range(91), measure)).toBe("month");
      expect(chartResolution(range(365), measure)).toBe("month");
    }
  });
});
