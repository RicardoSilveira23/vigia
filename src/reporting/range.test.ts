import { describe, expect, test } from "bun:test";
import { resolutionForDays, resolveRange } from "./range";
import { parseQuery } from "./rules";

const NOW = new Date("2024-01-15T12:34:56Z");

function resolve(search: string, earliest: Date | null = null) {
  const query = parseQuery(new URLSearchParams(search));
  if (!query.ok) throw new Error("bad query in test");
  return resolveRange(query, NOW, earliest);
}

function custom(days: number) {
  const from = new Date("2023-01-01T00:00:00Z");
  const to = new Date(from.getTime() + (days - 1) * 86_400_000);
  return resolve(`from=${from.toISOString().slice(0, 10)}&to=${to.toISOString().slice(0, 10)}`);
}

describe("range", () => {
  test("R336: 24h ends at the last whole hour and uses hourly bars, with no unfinished bar", () => {
    const day = resolve("range=24h");
    expect(day.end.toISOString()).toBe("2024-01-15T12:00:00.000Z");
    expect(day.start.toISOString()).toBe("2024-01-14T12:00:00.000Z");
    expect(day.resolution).toBe("hour");
    expect(day.unfinished).toBeNull();
    expect(day.previous?.start.toISOString()).toBe("2024-01-13T12:00:00.000Z");
    expect(day.previous?.end).toEqual(day.start);
  });

  test("R333, R335: 7d, 30d and 90d cover that many whole days ending with yesterday; today is the unfinished bar", () => {
    const week = resolve("range=7d");
    expect(week.start.toISOString()).toBe("2024-01-08T00:00:00.000Z");
    expect(week.end.toISOString()).toBe("2024-01-15T00:00:00.000Z");
    expect(week.resolution).toBe("day");
    expect(week.previous?.start.toISOString()).toBe("2024-01-01T00:00:00.000Z");
    expect(week.previous?.end).toEqual(week.start);
    expect(week.unfinished?.start.toISOString()).toBe("2024-01-15T00:00:00.000Z");
    expect(week.unfinished?.end.toISOString()).toBe("2024-01-16T00:00:00.000Z");
    const month = resolve("range=30d");
    expect(month.end.toISOString()).toBe("2024-01-15T00:00:00.000Z");
    expect(month.start.toISOString()).toBe("2023-12-16T00:00:00.000Z");
    expect(month.previous?.end).toEqual(month.start);
    const quarter = resolve("range=90d");
    expect((quarter.end.getTime() - quarter.start.getTime()) / 86_400_000).toBe(90);
    expect(quarter.resolution).toBe("day");
  });

  test("R334, R335: 12m covers the 12 whole months before the current one, with the current month unfinished", () => {
    const year = resolve("range=12m");
    expect(year.start.toISOString()).toBe("2023-01-01T00:00:00.000Z");
    expect(year.end.toISOString()).toBe("2024-01-01T00:00:00.000Z");
    expect(year.resolution).toBe("month");
    expect(year.previous?.start.toISOString()).toBe("2022-01-01T00:00:00.000Z");
    expect(year.previous?.end).toEqual(year.start);
    expect(year.unfinished?.start.toISOString()).toBe("2024-01-01T00:00:00.000Z");
    expect(year.unfinished?.end.toISOString()).toBe("2024-02-01T00:00:00.000Z");
  });

  test("R334: 12m with an end day shows the 12 months ending with that day's month, never past the last whole month", () => {
    const june = resolve("range=12m&end=2023-06-10");
    expect(june.start.toISOString()).toBe("2022-07-01T00:00:00.000Z");
    expect(june.end.toISOString()).toBe("2023-07-01T00:00:00.000Z");
    expect(june.unfinished).toBeNull();
    const current = resolve("range=12m&end=2024-01-10");
    expect(current.end.toISOString()).toBe("2024-01-01T00:00:00.000Z");
  });

  test("R333: a named range with an end day ends with that day and has no unfinished bar", () => {
    const stepped = resolve("range=7d&end=2024-01-10");
    expect(stepped.end.toISOString()).toBe("2024-01-11T00:00:00.000Z");
    expect(stepped.unfinished).toBeNull();
    const future = resolve("range=7d&end=2024-01-14");
    expect(future.end.toISOString()).toBe("2024-01-15T00:00:00.000Z");
    expect(future.unfinished).not.toBeNull();
  });

  test("R343, R334: bars are hourly for one day, daily up to 90 days and monthly beyond", () => {
    expect([1, 2, 90, 91].map((days) => custom(days).resolution)).toEqual([
      "hour",
      "day",
      "day",
      "month",
    ]);
    expect([1, 2, 90, 91].map(resolutionForDays)).toEqual(["hour", "day", "day", "month"]);
  });

  test("R31: a custom range runs from the first day to the end of the last, with an equal preceding range", () => {
    const range = resolve("from=2024-01-01&to=2024-01-10");
    expect(range.start.toISOString()).toBe("2024-01-01T00:00:00.000Z");
    expect(range.end.toISOString()).toBe("2024-01-11T00:00:00.000Z");
    expect(range.previous?.start.toISOString()).toBe("2023-12-22T00:00:00.000Z");
    expect(range.previous?.end).toEqual(range.start);
  });

  test("R334: All counts days while at most 90 whole days are stored and months beyond; it has no preceding period", () => {
    const range = resolve("range=all", new Date("2022-03-04T05:00:00Z"));
    expect(range.start.toISOString()).toBe("2022-03-04T00:00:00.000Z");
    expect(range.end.toISOString()).toBe("2024-01-01T00:00:00.000Z");
    expect(range.resolution).toBe("month");
    expect(range.previous).toBeNull();
    expect(range.unfinished?.start.toISOString()).toBe("2024-01-01T00:00:00.000Z");
    // 90 whole days stored (the 15th is today): days; 91: months.
    expect(resolve("range=all", new Date("2023-10-17T05:00:00Z")).resolution).toBe("day");
    expect(resolve("range=all", new Date("2023-10-16T05:00:00Z")).resolution).toBe("month");
    // 1 and 3 whole days stored.
    expect(resolve("range=all", new Date("2024-01-14T05:00:00Z")).end.toISOString()).toBe(
      "2024-01-15T00:00:00.000Z",
    );
    expect(resolve("range=all", new Date("2024-01-12T05:00:00Z")).resolution).toBe("day");
    const empty = resolve("range=all");
    expect(empty.start).toEqual(empty.end);
  });

  test("R31: an absurdly long custom range starts at the oldest data, or is cut, so that a page stays bounded", () => {
    const days = (range: { start: Date; end: Date }) =>
      (range.end.getTime() - range.start.getTime()) / 86_400_000;
    expect(days(resolve("from=1000-01-01&to=9999-12-31"))).toBe(3650);
    const kept = resolve("from=1924-02-01&to=2024-01-09", new Date("2023-06-01T05:00:00Z"));
    expect(kept.start.toISOString()).toBe("2023-06-01T00:00:00.000Z");
    expect(kept.end.toISOString()).toBe("2024-01-10T00:00:00.000Z");
    // A custom range of ordinary length is never moved.
    const ordinary = resolve("from=2020-01-01&to=2020-03-01", new Date("2023-06-01T05:00:00Z"));
    expect(ordinary.start.toISOString()).toBe("2020-01-01T00:00:00.000Z");
  });
});
