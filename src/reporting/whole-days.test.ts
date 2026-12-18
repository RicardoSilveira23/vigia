import { afterEach, describe, expect, test } from "bun:test";
import { DAY_MS, floorDay } from "../collection/window";
import { dayWindow } from "./breakdowns";
import { resolveRange } from "./range";
import { parseQuery } from "./rules";
import { seedBreakdown, seedTraffic } from "./seed";
import { type Fixture, fixture } from "./test-support";

const SITE = "example.com";
const RANGES = ["24h", "7d", "30d", "90d", "12m", "all"] as const;

function resolve(range: string, now: Date, earliest: Date | null) {
  const query = parseQuery(new URLSearchParams(`range=${range}`), now);
  if (!query.ok) throw new Error("bad query in test");
  return resolveRange(query, now, earliest);
}

const iso = (d: Date) => d.toISOString();

describe("whole days at the edges of the day and the month", () => {
  test("R333, R335: at 00:30 and 23:30 UTC a range ends with yesterday and today is the unfinished bar", () => {
    for (const time of ["2024-01-15T00:30:00Z", "2024-01-15T23:30:00Z"]) {
      const now = new Date(time);
      const week = resolve("7d", now, null);
      expect(iso(week.start)).toBe("2024-01-08T00:00:00.000Z");
      expect(iso(week.end)).toBe("2024-01-15T00:00:00.000Z");
      expect(iso(week.unfinished?.start ?? now)).toBe("2024-01-15T00:00:00.000Z");
      expect(dayWindow(week, now)).toEqual({ from: "2024-01-08", to: "2024-01-15", due: 7 });
    }
  });

  test("R336: at 00:30 UTC the last 24 hours are yesterday; at 23:30 they hold no whole day but start inside one", () => {
    const early = new Date("2024-01-15T00:30:00Z");
    const day = resolve("24h", early, null);
    expect(iso(day.start)).toBe("2024-01-14T00:00:00.000Z");
    expect(dayWindow(day, early).due).toBe(1);
    const late = new Date("2024-01-15T23:30:00Z");
    expect(dayWindow(resolve("24h", late, null), late).due).toBe(0);
  });

  test("R333, R337: on the first of a month and at the end of February ranges and steps keep to whole days", () => {
    const first = new Date("2024-03-01T00:30:00Z");
    const month = resolve("30d", first, null);
    // 2024 is a leap year: the 30 days ending 29 February start on 31 January.
    expect(iso(month.start)).toBe("2024-01-31T00:00:00.000Z");
    expect(iso(month.end)).toBe("2024-03-01T00:00:00.000Z");
    expect(month.previous?.end).toEqual(month.start);
    const year = resolve("12m", first, null);
    expect(iso(year.start)).toBe("2023-03-01T00:00:00.000Z");
    expect(iso(year.end)).toBe("2024-03-01T00:00:00.000Z");
    expect(iso(year.unfinished?.start ?? first)).toBe("2024-03-01T00:00:00.000Z");
    const late = new Date("2023-03-01T12:00:00Z");
    // 28 days in February 2023: the 90 days still add up.
    const quarter = resolve("90d", late, null);
    expect((quarter.end.getTime() - quarter.start.getTime()) / DAY_MS).toBe(90);
    expect(iso(quarter.end)).toBe("2023-03-01T00:00:00.000Z");
  });

  test("R334: All holds 1, 3 and 40 stored days as days, with today outside", () => {
    const now = new Date("2024-01-15T12:00:00Z");
    for (const stored of [1, 3, 40]) {
      const earliest = new Date(floorDay(now).getTime() - stored * DAY_MS);
      const range = resolve("all", now, earliest);
      expect(range.resolution).toBe("day");
      expect((range.end.getTime() - range.start.getTime()) / DAY_MS).toBe(stored);
      expect(dayWindow(range, now).due).toBe(stored);
      expect(range.previous).toBeNull();
    }
  });
});

describe("every list counts the same days as its figure", () => {
  let fx: Fixture;
  afterEach(() => fx.close());

  for (const time of ["2024-01-15T00:30:00Z", "2024-01-15T12:00:00Z", "2024-03-01T23:30:00Z"]) {
    test(`R338: at ${time} the stored hours and each list cover the days of the window`, () => {
      fx = fixture();
      const now = new Date(time);
      const first = new Date("2023-06-01T00:00:00Z");
      const today = floorDay(now);
      // Hours up to the last whole one, and the daily lists up to yesterday.
      seedTraffic(fx.store, {
        sites: [SITE],
        from: first,
        to: new Date(now.getTime() - 3_600_000),
      });
      for (const breakdown of ["path", "browser_path", "browser_referrer"]) {
        seedBreakdown(fx.store, {
          site: SITE,
          breakdown,
          from: first,
          to: today,
          values: [{ value: "/a", perDay: 3 }],
        });
      }
      for (const name of RANGES) {
        const range = resolve(name, now, first);
        const window = dayWindow(range, now);
        // Today is in none of them.
        expect(Date.parse(`${window.to}T00:00:00Z`)).toBeLessThanOrEqual(today.getTime());
        if (window.due === 0) continue;
        // Days before the first stored one are in the window, and left out of every figure and list.
        const held = Math.max(
          0,
          (Date.parse(`${window.to}T00:00:00Z`) -
            Math.max(Date.parse(`${window.from}T00:00:00Z`), first.getTime())) /
            DAY_MS,
        );
        // The figure: the days with all 24 hours stored.
        const hours = new Map<string, number>();
        for (const row of fx.reading.hourlySeries(
          SITE,
          new Date(`${window.from}T00:00:00Z`),
          new Date(`${window.to}T00:00:00Z`),
          20,
        )) {
          const day = row.key.slice(0, 10);
          hours.set(day, (hours.get(day) ?? 0) + 1);
        }
        const figureDays = [...hours.values()].filter((n) => n === 24).length;
        expect(figureDays).toBe(held);
        for (const list of ["path", "browser_path", "browser_referrer"]) {
          const days = fx.reading.completeDays(SITE, list, window.from, window.to);
          expect(days.length).toBe(held);
          const rows = fx.reading.breakdown(SITE, window.from, window.to, {
            edge: list === "path" ? "path" : null,
            browser: list === "path" ? "browser_path" : list,
            rank: list === "path" ? "edge" : "browser",
            limit: 50,
          }).rows;
          const total = rows.reduce((n, r) => n + (r.edge ?? r.browser ?? 0), 0);
          expect(total).toBe(held * 3);
        }
      }
    });
  }
});
