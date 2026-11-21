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
  test("R31: 24h and 7d end at the last whole hour and use hourly points", () => {
    const day = resolve("range=24h");
    expect(day.end.toISOString()).toBe("2024-01-15T12:00:00.000Z");
    expect(day.start.toISOString()).toBe("2024-01-14T12:00:00.000Z");
    expect(day.resolution).toBe("hour");
    const week = resolve("range=7d");
    expect(week.start.toISOString()).toBe("2024-01-08T12:00:00.000Z");
    expect(week.resolution).toBe("hour");
    expect(week.previous?.start.toISOString()).toBe("2024-01-01T12:00:00.000Z");
    expect(week.previous?.end.toISOString()).toBe("2024-01-08T12:00:00.000Z");
  });

  test("R31: 30d, 90d and 12m end with the current UTC day; 30d and 90d are daily, 12m monthly", () => {
    const month = resolve("range=30d");
    expect(month.end.toISOString()).toBe("2024-01-16T00:00:00.000Z");
    expect(month.start.toISOString()).toBe("2023-12-17T00:00:00.000Z");
    expect(month.resolution).toBe("day");
    expect(month.previous?.end).toEqual(month.start);
    expect(resolve("range=90d").resolution).toBe("day");
    const year = resolve("range=12m");
    expect(year.resolution).toBe("month");
    expect((year.end.getTime() - year.start.getTime()) / 86_400_000).toBe(365);
  });

  test("R31: a custom range of 7, 8, 180 and 181 days gives hourly, daily, daily and monthly points", () => {
    expect([7, 8, 180, 181].map((days) => custom(days).resolution)).toEqual([
      "hour",
      "day",
      "day",
      "month",
    ]);
    expect([7, 180, 181].map(resolutionForDays)).toEqual(["hour", "day", "month"]);
  });

  test("R31: a custom range runs from the first day to the end of the last, with an equal preceding range", () => {
    const range = resolve("from=2024-01-01&to=2024-01-10");
    expect(range.start.toISOString()).toBe("2024-01-01T00:00:00.000Z");
    expect(range.end.toISOString()).toBe("2024-01-11T00:00:00.000Z");
    expect(range.previous?.start.toISOString()).toBe("2023-12-22T00:00:00.000Z");
    expect(range.previous?.end).toEqual(range.start);
  });

  test("R31: all starts at the earliest stored data, has no preceding range, and copes with none", () => {
    const range = resolve("range=all", new Date("2022-03-04T05:00:00Z"));
    expect(range.start.toISOString()).toBe("2022-03-04T00:00:00.000Z");
    expect(range.end.toISOString()).toBe("2024-01-16T00:00:00.000Z");
    expect(range.resolution).toBe("month");
    expect(range.previous).toBeNull();
    const empty = resolve("range=all");
    expect(empty.start.toISOString()).toBe("2024-01-15T00:00:00.000Z");
    expect(empty.resolution).toBe("hour");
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
