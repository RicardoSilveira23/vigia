import { describe, expect, test } from "bun:test";
import { DAY_MS } from "../collection/window";
import { chartResolution, isCount, offersHour } from "./measures";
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
  test("R159: per hour is offered for the two counts in ranges of 2 to 30 days, and for nothing else", () => {
    expect(isCount("visits")).toBe(true);
    expect(isCount("views")).toBe(true);
    expect(isCount("speed")).toBe(false);
    expect(isCount("notfound")).toBe(false);
    for (const days of [2, 7, 8, 30]) {
      expect(offersHour(range(days), "visits")).toBe(true);
      expect(offersHour(range(days), "views")).toBe(true);
      expect(offersHour(range(days), "speed")).toBe(false);
      expect(offersHour(range(days), "notfound")).toBe(false);
    }
    // 24 hours is hours already; 31 days and longer have no hours.
    for (const days of [1, 31, 90, 365]) expect(offersHour(range(days), "visits")).toBe(false);
  });

  test("R159: counts follow the grain up to 30 days, a single day is always hours, longer ranges and the other measures are days or months", () => {
    expect(chartResolution(range(1), "visits", "day")).toBe("hour");
    expect(chartResolution(range(1), "visits", "hour")).toBe("hour");
    for (const days of [7, 30]) {
      expect(chartResolution(range(days), "views", "day")).toBe("day");
      expect(chartResolution(range(days), "views", "hour")).toBe("hour");
      // Loading speed and the not-found share are stored per day.
      expect(chartResolution(range(days), "speed", "hour")).toBe("day");
      expect(chartResolution(range(days), "notfound", "hour")).toBe("day");
    }
    expect(chartResolution(range(1), "speed", "day")).toBe("day");
    // Past 30 days the grain is ignored; past 90 days a bar is a month (R343).
    expect(chartResolution(range(90), "visits", "hour")).toBe("day");
    expect(chartResolution(range(91), "visits", "hour")).toBe("month");
    expect(chartResolution(range(365), "visits", "hour")).toBe("month");
    expect(chartResolution(range(365), "speed", "day")).toBe("month");
  });
});
