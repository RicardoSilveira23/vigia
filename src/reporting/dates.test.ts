import { describe, expect, test } from "bun:test";
import { prng } from "../ingest/rules/test-gen";
import {
  addDays,
  addedDay,
  addedHour,
  changePercent,
  comparison,
  drawnRange,
  EARLIEST_DAY,
  firstHours,
  isRangeLength,
  maxBack,
  RANGE_LENGTHS,
  rangeAt,
  rangeBefore,
  runningDay,
  sameDayIn,
  todayIn,
} from "./dates";

const ZONES = ["UTC", "Europe/Lisbon", "America/New_York", "Asia/Kolkata", "Australia/Lord_Howe"];

describe("the part of a range that is drawn", () => {
  const TODAY = "2026-12-23";
  /** Bars drawn and the first day drawn, counting since `day`. */
  const drawn = (length: "7d" | "30d" | "12m", since: string | null, back = 0) => {
    const range = drawnRange(rangeAt(length, TODAY, back), since);
    expect(range.from).toBe(range.buckets[0]?.from ?? "");
    return [range.buckets.length, range.from];
  };

  test.each([
    [1, 7, "2026-12-17"],
    [6, 7, "2026-12-17"],
    [7, 7, "2026-12-17"],
    [8, 8, "2026-12-16"],
    [29, 29, "2026-11-25"],
    [30, 30, "2026-11-24"],
    [31, 30, "2026-11-24"],
  ])("R480: on day %p of counting 30 days draw %p, from %s", (day, bars, from) => {
    expect(drawn("30d", addDays(TODAY, 1 - day))).toEqual([bars, from]);
    expect(drawn("7d", addDays(TODAY, 1 - day))).toEqual([7, "2026-12-17"]);
  });

  test.each([
    ["2026-12-23", 3, "2026-10-01"],
    ["2026-11-30", 3, "2026-10-01"],
    ["2026-10-01", 3, "2026-10-01"],
    ["2026-09-30", 4, "2026-09-01"],
    ["2026-01-31", 12, "2026-01-01"],
    ["2025-12-31", 12, "2026-01-01"],
  ])("R480: counting since %s, 12 months draw %p, from %s", (since, bars, from) => {
    expect(drawn("12m", since)).toEqual([bars, from]);
  });

  test("R480: one range back is cut the same way, and keeps its last day", () => {
    // 25 Oct to 23 Nov.
    expect(drawn("30d", "2026-11-22", 1)).toEqual([7, "2026-11-17"]);
    expect(drawn("30d", "2026-11-10", 1)).toEqual([14, "2026-11-10"]);
    expect(drawn("30d", "2026-10-01", 1)).toEqual([30, "2026-10-25"]);
    const back = rangeAt("30d", TODAY, 1);
    expect(drawnRange(back, "2026-11-10")).toMatchObject({
      to: back.to,
      back: 1,
      endsToday: false,
    });
  });

  test("R480: a range with no counted day stays whole", () => {
    expect(drawn("30d", "2026-11-24", 1)).toEqual([30, "2026-10-25"]);
    expect(drawn("30d", null)).toEqual([30, "2026-11-24"]);
  });
});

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

describe("the spans a change compares", () => {
  const span = (from: string, to: string) => ({ from: Date.parse(from), to: Date.parse(to) });
  const spans = (length: "7d" | "30d" | "12m", now: string, zone = "UTC", back = 0) => {
    const at = Date.parse(now);
    return comparison(rangeAt(length, todayIn(at, zone), back), at, zone);
  };

  test("R403: up to the running hour, with as many hours of the matching day", () => {
    expect(spans("7d", "2026-12-20T15:20Z")).toEqual({
      from: "2026-12-07",
      to: "2026-12-12",
      hours: span("2026-12-13T00:00Z", "2026-12-13T14:00Z"),
      leftOut: span("2026-12-20T15:00Z", "2026-12-20T23:00Z"),
    });
    expect(spans("30d", "2026-12-20T01:00Z")).toEqual({
      from: "2026-10-22",
      to: "2026-11-19",
      hours: span("2026-11-20T00:00Z", "2026-11-20T00:00Z"),
      leftOut: span("2026-12-20T01:00Z", "2026-12-20T23:00Z"),
    });
  });

  test("R403: early in a month, 7 days match the last day before, not the day of the month", () => {
    expect(spans("7d", "2026-12-03T15:20Z")).toEqual({
      from: "2026-11-20",
      to: "2026-11-25",
      hours: span("2026-11-26T00:00Z", "2026-11-26T14:00Z"),
      leftOut: span("2026-12-03T15:00Z", "2026-12-03T23:00Z"),
    });
  });

  test("R403: at midnight no hour of today has ended", () => {
    expect(spans("7d", "2026-12-20T00:00Z")).toEqual({
      from: "2026-12-07",
      to: "2026-12-12",
      hours: null,
      leftOut: span("2026-12-20T00:00Z", "2026-12-20T23:00Z"),
    });
  });

  test("R403: a running hour that began yesterday is left out of both sides", () => {
    // 00:10 on the 20th in Kolkata; the hour from 18:00 UTC began at 23:30 on the 19th.
    expect(spans("7d", "2026-12-19T18:40Z", "Asia/Kolkata")).toEqual({
      from: "2026-12-07",
      to: "2026-12-11",
      hours: span("2026-12-11T19:00Z", "2026-12-12T17:00Z"),
      leftOut: span("2026-12-19T18:00Z", "2026-12-20T18:00Z"),
    });
  });

  test("R403, R403a: 12 months match the day of the month, or that month's last day", () => {
    const last = (now: string) => {
      const { from, to, hours } = spans("12m", now);
      return [from, to, hours?.from === undefined ? null : new Date(hours.from).toISOString()];
    };
    expect(last("2026-12-18T14:05Z")).toEqual([
      "2025-01-01",
      "2025-12-17",
      "2025-12-18T00:00:00.000Z",
    ]);
    expect(last("2028-02-29T10:20Z")).toEqual([
      "2026-03-01",
      "2027-02-27",
      "2027-02-28T00:00:00.000Z",
    ]);
    // The day after 28 February 2028 comes after the matching day.
    expect(last("2029-02-28T10:20Z")).toEqual([
      "2027-03-01",
      "2028-02-27",
      "2028-02-28T00:00:00.000Z",
    ]);
    expect(last("2028-01-31T10:20Z")).toEqual([
      "2026-02-01",
      "2027-01-30",
      "2027-01-31T00:00:00.000Z",
    ]);
    // The first of a month: the whole days end with the month before.
    expect(last("2028-03-01T10:20Z")[1]).toBe("2027-02-28");
  });

  test("R403: a matching day shorter than today gives its own hours, never the next day's", () => {
    // Troll goes back two hours: 25 October 2026 has 26 hours, the 18th 24. 25 have ended.
    expect(spans("7d", "2026-10-25T23:10Z", "Antarctica/Troll")).toEqual({
      from: "2026-10-12",
      to: "2026-10-17",
      hours: span("2026-10-17T22:00Z", "2026-10-18T21:00Z"),
      leftOut: span("2026-10-25T23:00Z", "2026-10-25T23:00Z"),
    });
  });

  test("R42: a range that has ended is compared with the whole range before", () => {
    const whole = { hours: null, leftOut: null };
    expect(spans("7d", "2026-12-20T15:20Z", "UTC", 1)).toEqual({
      from: "2026-11-30",
      to: "2026-12-06",
      ...whole,
    });
    expect(spans("12m", "2026-12-20T15:20Z", "UTC", 1)).toEqual({
      from: "2024-01-01",
      to: "2024-12-31",
      ...whole,
    });
  });

  test("R403: both sides hold as many hours as each other, clock changes aside (property)", () => {
    const next = prng(403);
    for (let run = 0; run < 300; run += 1) {
      const zone = ZONES[Math.floor(next() * ZONES.length)] as string;
      const now = Date.UTC(2024, 0, 1) + Math.floor(next() * 5 * 365 * 86_400_000);
      for (const length of RANGE_LENGTHS) {
        const range = rangeAt(length, todayIn(now, zone));
        const { from, to, hours, leftOut } = comparison(range, now, zone);
        expect(from).toBe(rangeBefore(range, range.to).from);
        // The hours follow the whole days without a gap, and are fewer than a day's.
        expect(to < range.from).toBe(true);
        if (hours !== null) {
          expect(todayIn(hours.from, zone)).toBe(addDays(to, 1));
          expect(todayIn(hours.to, zone)).toBe(addDays(to, 1));
          expect(todayIn(hours.from - 3_600_000, zone)).toBe(to);
        }
        // What is left out starts with the running hour and ends with today.
        expect(leftOut?.from).toBe(Math.floor(now / 3_600_000) * 3_600_000);
        expect(todayIn(leftOut?.to ?? 0, zone)).toBe(range.to);
        expect(todayIn((leftOut?.to ?? 0) + 3_600_000, zone)).toBe(addDays(range.to, 1));
      }
    }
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

test("R43: the hour a site was added in is named only when it began the day before", () => {
  const added = (at: string, zone: string) => addedHour(Date.parse(at), zone);
  // 00:05 in Kolkata, in the hour that began there at 23:30.
  const began = Date.parse("2026-05-31T18:00Z");
  expect(added("2026-05-31T18:35Z", "Asia/Kolkata")).toEqual({ from: began, to: began });
  expect(added("2026-05-31T18:29Z", "Asia/Kolkata")).toBeNull();
  expect(added("2026-05-31T19:05Z", "Asia/Kolkata")).toBeNull();
  expect(added("2026-05-31T23:05Z", "Europe/Lisbon")).toBeNull();
});

describe("the running day and the hours of a day", () => {
  test("R534: a day has as many ended hours as began and ended on it", () => {
    const utc = (h: number, m: number) => runningDay(Date.UTC(2026, 11, 18, h, m), "UTC");
    expect(utc(0, 0)).toEqual({ day: "2026-12-18", ended: 0 });
    expect(utc(0, 59)).toEqual({ day: "2026-12-18", ended: 0 });
    expect(utc(1, 0)).toEqual({ day: "2026-12-18", ended: 1 });
    expect(utc(23, 59)).toEqual({ day: "2026-12-18", ended: 23 });
  });

  test("R534: in a zone half an hour off, yesterday runs until its last hour has ended", () => {
    const local = (h: number, m: number) =>
      runningDay(Date.UTC(2026, 11, 17, h, m), "Asia/Kolkata");
    expect(local(18, 29)).toEqual({ day: "2026-12-17", ended: 23 }); // 23:59
    expect(local(18, 59)).toEqual({ day: "2026-12-17", ended: 23 }); // 00:29 on the 18th
    expect(local(19, 0)).toEqual({ day: "2026-12-18", ended: 0 }); // 00:30
  });

  test("R534: the first hours of a day are no more than it has over a clock change", () => {
    const hours = (day: string, count: number) => {
      const span = firstHours(day, count, "Europe/Lisbon");
      return span === null
        ? null
        : [new Date(span.from).toISOString(), (span.to - span.from) / 3_600_000 + 1];
    };
    expect(hours("2026-12-18", 0)).toBeNull();
    expect(hours("2026-12-18", 14)).toEqual(["2026-12-18T00:00:00.000Z", 14]);
    // 29 March has 23 hours and 25 October 25.
    expect(hours("2026-03-29", 24)).toEqual(["2026-03-29T00:00:00.000Z", 23]);
    expect(hours("2026-10-25", 24)).toEqual(["2026-10-24T23:00:00.000Z", 24]);
    expect(hours("2026-10-25", 30)).toEqual(["2026-10-24T23:00:00.000Z", 25]);
  });

  test("R403, R534: a day has its like in every month, the last one where the month is shorter", () => {
    expect(sameDayIn("2026-11-30", "2026-12-18")).toBe("2026-11-18");
    expect(sameDayIn("2026-11-30", "2026-12-31")).toBe("2026-11-30");
    expect(sameDayIn("2027-02-28", "2028-02-29")).toBe("2027-02-28");
  });
});
