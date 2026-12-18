import { describe, expect, test } from "bun:test";
import { hourIso } from "../collection/store";
import { DAY_MS, HOUR_MS } from "../collection/window";
import { type Fixture, fixture } from "./test-support";
import { compareToday, hourLabel, MIN_DAYS, readTodaySoFar } from "./today-so-far";

describe("the rules", () => {
  test("R340: today's figure is compared with the mean of at least 7 days", () => {
    const days = [100, 120, 80, 90, 110, 300, 100];
    const figures = compareToday(150, 12, days);
    expect(figures.usual).toBe(900 / 7);
    expect(figures.change).toBeCloseTo(((150 - 900 / 7) / (900 / 7)) * 100, 9);
    expect(compareToday(80, 12, days).change).toBeLessThan(0);
  });

  test("R340: with fewer than 7 days the figure stands alone", () => {
    expect(MIN_DAYS).toBe(7);
    const six = compareToday(192, 12, [100, 120, 80, 90, 110, 95]);
    expect(six).toEqual({ visits: 192, hour: 12, usual: null, change: null });
    expect(compareToday(192, 12, [1, 2, 3, 4, 5, 6, 13]).usual).toBe(34 / 7);
  });

  test("R340: a usual figure of 0 has no change", () => {
    expect(compareToday(5, 3, [0, 0, 0, 0, 0, 0, 0])).toEqual({
      visits: 5,
      hour: 3,
      usual: 0,
      change: null,
    });
  });

  test("R340: the hour is named in UTC", () => {
    expect(hourLabel(12)).toBe("12:00 UTC");
    expect(hourLabel(7)).toBe("07:00 UTC");
  });
});

describe("reading the store", () => {
  // The fake clock starts at 2024-01-15T12:00:00Z: the hours 00 to 11 of today have ended.
  const NOW = new Date("2024-01-15T12:00:00Z");
  const TODAY = new Date("2024-01-15T00:00:00Z");
  let fx: Fixture;

  function seed(
    site: string,
    days: number,
    visitsOf: (day: number, hour: number) => number | null,
  ) {
    const rows = [];
    for (let d = days; d >= 0; d--) {
      for (let h = 0; h < 24; h++) {
        const at = new Date(TODAY.getTime() - d * DAY_MS + h * HOUR_MS);
        if (at.getTime() >= NOW.getTime()) continue;
        const visits = visitsOf(d, h);
        if (visits === null) continue;
        rows.push({
          site,
          hour: hourIso(at),
          requests: 10,
          pageViews: 10,
          visits,
          bytes: 1,
          cachedRequests: 1,
        });
      }
    }
    fx.store.writeHourly(rows, undefined);
  }

  test("R340: a day that rose in one hour moves the mean, which the median would not", () => {
    fx = fixture();
    // Eight preceding days of one visit an hour, one of them with 49 in its first hour.
    seed("example.com", 8, (day, hour) => (day === 2 && hour === 0 ? 49 : 1));
    const figures = readTodaySoFar(fx.reading, ["example.com"], NOW);
    fx.close();
    expect(figures?.usual).toBe((7 * 12 + 60) / 8);
  });

  test("R340: today's hours so far against the mean of the same hours of the 28 days before", () => {
    fx = fixture();
    // One visit an hour on the preceding days, two on today's 12 hours: 24 against a usual 12.
    seed("example.com", 28, (day) => (day === 0 ? 2 : 1));
    const figures = readTodaySoFar(fx.reading, ["example.com"], NOW);
    fx.close();
    expect(figures).toEqual({ visits: 24, hour: 12, usual: 12, change: 100 });
  });

  test("R340: the hours after the named hour on the preceding days are not counted", () => {
    fx = fixture();
    seed("example.com", 28, (day, hour) => (day === 0 ? 1 : hour < 12 ? 1 : 1000));
    const figures = readTodaySoFar(fx.reading, ["example.com"], NOW);
    fx.close();
    expect(figures?.usual).toBe(12);
  });

  test("R340: sites add up, and the history of fewer than 7 days gives today's figure alone", () => {
    fx = fixture();
    seed("a.example.com", 5, () => 3);
    seed("b.example.com", 5, () => 2);
    const figures = readTodaySoFar(fx.reading, ["a.example.com", "b.example.com"], NOW);
    fx.close();
    expect(figures).toEqual({ visits: 60, hour: 12, usual: null, change: null });
  });

  test("R340: a day with an hour not stored is left out, so 7 whole days are needed", () => {
    fx = fixture();
    // Eight preceding days, one of them short of an hour: 7 whole days remain.
    seed("example.com", 8, (day, hour) => (day === 3 && hour === 5 ? null : 1));
    expect(readTodaySoFar(fx.reading, ["example.com"], NOW)?.usual).toBe(12);
    fx.close();
    fx = fixture();
    // Seven preceding days, one of them short: 6 remain.
    seed("example.com", 7, (day, hour) => (day === 3 && hour === 5 ? null : 1));
    expect(readTodaySoFar(fx.reading, ["example.com"], NOW)?.usual).toBeNull();
    fx.close();
  });

  test("R340: before the first hour of the day has ended there is nothing so far", () => {
    fx = fixture();
    const figures = readTodaySoFar(fx.reading, ["example.com"], new Date("2024-01-15T00:20:00Z"));
    fx.close();
    expect(figures).toBeNull();
  });
});
