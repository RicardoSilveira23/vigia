import { describe, expect, test } from "bun:test";
import type { AlertDevice, KeptAlert } from "../store";
import {
  isBusy,
  isOwed,
  isQuiet,
  isWeeklyTime,
  nextPassIn,
  quietFrom,
  secondPassIn,
  ttlSeconds,
  usualOf,
  weekdayOf,
} from "./rules";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const LISBON = "Europe/Lisbon";
const KOLKATA = "Asia/Kolkata";
const at = (text: string) => Date.parse(text);

describe("quiet hours", () => {
  test("R455: they run from 22:00 to 08:00 on the instance's clock", () => {
    for (const [time, quiet] of [
      ["2026-07-01T06:59:59+01:00", true],
      ["2026-07-01T07:59:59+01:00", true],
      ["2026-07-01T08:00:00+01:00", false],
      ["2026-07-01T21:59:59+01:00", false],
      ["2026-07-01T22:00:00+01:00", true],
      ["2026-07-02T00:00:00+01:00", true],
    ] as const) {
      expect([time, isQuiet(at(time), LISBON)]).toEqual([time, quiet]);
    }
    // A zone off by half an hour.
    expect(isQuiet(at("2026-07-01T21:59:59+05:30"), KOLKATA)).toBe(false);
    expect(isQuiet(at("2026-07-01T22:00:00+05:30"), KOLKATA)).toBe(true);
    expect(isQuiet(at("2026-07-01T07:59:59+05:30"), KOLKATA)).toBe(true);
    expect(isQuiet(at("2026-07-01T08:00:00+05:30"), KOLKATA)).toBe(false);
  });

  test("R455: they begin at 22:00 on the days the clock changes, both ways", () => {
    // Lisbon: 29 March 2026 is an hour short, 25 October an hour long.
    expect(quietFrom(at("2026-03-29T08:00:00+01:00"), LISBON)).toBe(
      at("2026-03-29T22:00:00+01:00"),
    );
    expect(quietFrom(at("2026-10-25T08:00:00Z"), LISBON)).toBe(at("2026-10-25T22:00:00Z"));
    expect(quietFrom(at("2026-07-01T21:59:30+05:30"), KOLKATA)).toBe(
      at("2026-07-01T22:00:00+05:30"),
    );
    // Nuuk changes its clock late in the evening of 28 March 2026, inside the quiet hours.
    const nuuk = "America/Nuuk";
    expect(quietFrom(at("2026-03-28T12:00:00-02:00"), nuuk)).toBe(at("2026-03-28T22:00:00-02:00"));
    const quiet = at("2026-07-01T23:10:00+01:00");
    expect(quietFrom(quiet, LISBON)).toBe(quiet);
  });
});

describe("the time to live", () => {
  const ttl = (raised: string, now: string, zone = LISBON) => ttlSeconds(at(raised), at(now), zone);

  test("R455: it ends at 22:00 or when 24 hours have passed, whichever is first", () => {
    expect(ttl("2026-07-01T10:00:00+01:00", "2026-07-01T10:00:00+01:00")).toBe(12 * 3600);
    // Raised yesterday at 19:00, sent at 08:00: 11 hours are left of the 24.
    expect(ttl("2026-07-01T19:00:00+01:00", "2026-07-02T08:00:00+01:00")).toBe(11 * 3600);
    // Raised yesterday at 23:00: 22:00 comes first.
    expect(ttl("2026-07-01T23:00:00+01:00", "2026-07-02T08:00:00+01:00")).toBe(14 * 3600);
    // Rounded down, never past the end.
    expect(ttl("2026-07-01T10:00:00+01:00", "2026-07-01T21:59:58.500+01:00")).toBe(1);
    expect(ttl("2026-07-01T10:00:00+01:00", "2026-07-01T21:59:59.500+01:00")).toBe(0);
  });

  test("R455: nothing is sent in the quiet hours, from 24 hours on, or before it was raised", () => {
    expect(ttl("2026-07-01T21:59:00+01:00", "2026-07-01T22:00:00+01:00")).toBeNull();
    expect(ttl("2026-07-01T21:59:00+01:00", "2026-07-02T07:59:59+01:00")).toBeNull();
    expect(ttl("2026-07-01T21:59:00+01:00", "2026-07-02T08:00:00+01:00")).not.toBeNull();
    expect(ttl("2026-07-01T10:00:00+01:00", "2026-07-02T09:59:59+01:00")).toBe(1);
    expect(ttl("2026-07-01T10:00:00+01:00", "2026-07-02T10:00:00+01:00")).toBeNull();
    expect(ttl("2026-07-01T10:00:00+01:00", "2026-07-01T09:59:59+01:00")).toBeNull();
  });

  test("R455: 24 hours are hours, not a day of the clock, over a clock change", () => {
    // 28 March 19:00 to 29 March 20:00 is 24 hours: the night is an hour short.
    expect(ttl("2026-03-28T19:00:00Z", "2026-03-29T08:00:00+01:00")).toBe(12 * 3600);
    expect(ttl("2026-10-24T19:00:00+01:00", "2026-10-25T08:00:00Z")).toBe(10 * 3600);
  });

  test("R455: at any time in any zone, a message ends outside the quiet hours and within 24 hours", () => {
    const zones = [LISBON, KOLKATA, "UTC", "America/Nuuk", "Australia/Lord_Howe", "Asia/Kathmandu"];
    let sent = 0;
    for (const zone of zones) {
      for (let i = 0; i < 1200; i += 1) {
        const now = at("2026-01-01T00:00:00Z") + i * (7 * HOUR + 11 * MINUTE + 1234);
        const raised = now - ((i * 37) % 1500) * MINUTE;
        const seconds = ttlSeconds(raised, now, zone);
        if (seconds === null) {
          expect(isQuiet(now, zone) || now - raised >= 24 * HOUR).toBe(true);
          continue;
        }
        sent += 1;
        const end = now + seconds * 1000;
        expect(end).toBeLessThanOrEqual(raised + 24 * HOUR);
        for (let t = now; t < end; t += 10 * MINUTE) expect(isQuiet(t, zone)).toBe(false);
        // No shorter than it has to be.
        expect(end + 1000 > raised + 24 * HOUR || isQuiet(end + 1000, zone)).toBe(true);
      }
    }
    expect(sent).toBeGreaterThan(2000);
  });
});

describe("the weekly summary", () => {
  test("R453: it is raised on Sunday from 19:00 to midnight on the instance's clock", () => {
    for (const [time, zone, due] of [
      ["2026-11-08T18:59:59Z", LISBON, false],
      ["2026-11-08T19:00:00Z", LISBON, true],
      ["2026-11-08T23:59:59Z", LISBON, true],
      ["2026-11-09T00:00:00Z", LISBON, false],
      ["2026-11-09T19:00:00Z", LISBON, false],
      ["2026-11-07T19:00:00Z", LISBON, false],
      // The Sundays the clock changes.
      ["2026-03-29T17:59:59Z", LISBON, false],
      ["2026-03-29T18:00:00Z", LISBON, true],
      ["2026-10-25T18:59:59Z", LISBON, false],
      ["2026-10-25T19:00:00Z", LISBON, true],
      ["2026-11-08T18:59:59+05:30", KOLKATA, false],
      ["2026-11-08T19:00:00+05:30", KOLKATA, true],
      ["2026-11-09T00:00:00+05:30", KOLKATA, false],
    ] as const) {
      expect([time, isWeeklyTime(at(time), zone)]).toEqual([time, due]);
    }
  });

  test("R453: weekdays are named", () => {
    const days = ["2026-11-02", "2026-11-03", "2026-11-04", "2026-11-05", "2026-11-06"];
    expect([...days, "2026-11-07", "2026-11-08"].map(weekdayOf)).toEqual([
      "Monday",
      "Tuesday",
      "Wednesday",
      "Thursday",
      "Friday",
      "Saturday",
      "Sunday",
    ]);
  });
});

describe("a busy day", () => {
  test("R454: usual is the median of 4, and none with fewer", () => {
    expect(usualOf([40, 1000, 44, 2])).toBe(42);
    // By size, not as text.
    expect(usualOf([9, 10, 100, 8])).toBe(9.5);
    expect(usualOf([0, 0, 0, 90])).toBe(0);
    expect(usualOf([10, 10, 10])).toBeNull();
    expect(usualOf([])).toBeNull();
  });

  test("R454: it takes 3 times the usual and 30 visits, both reached exactly", () => {
    expect(isBusy(60, 20)).toBe(true);
    expect(isBusy(59, 20)).toBe(false);
    expect(isBusy(30, 10)).toBe(true);
    expect(isBusy(29, 5)).toBe(false);
    // A median between two days: 3 times 10.5 is 31.5.
    expect(isBusy(31, 10.5)).toBe(false);
    expect(isBusy(32, 10.5)).toBe(true);
    expect(isBusy(30, 0)).toBe(true);
    expect(isBusy(29, 0)).toBe(false);
  });
});

describe("what a device is owed", () => {
  const alert = (raisedAt: number, doneFor: string[] = []): KeptAlert => ({
    tag: "t",
    kind: "busy",
    siteId: 1,
    day: "2026-11-03",
    raisedAt,
    title: "",
    body: "text",
    path: "/",
    doneFor,
  });
  const device = (addedAt: number, busy: number | null): AlertDevice => ({
    id: "d",
    endpoint: "",
    p256dh: "",
    auth: "",
    origin: "",
    addedAt,
    since: { weekly: 0, busy },
    lastSend: null,
  });

  test("R456a: nothing raised before it was added or before the kind was switched on", () => {
    expect(isOwed(alert(100), device(50, 100))).toBe(true);
    expect(isOwed(alert(99), device(50, 100))).toBe(false);
    expect(isOwed(alert(99), device(100, 50))).toBe(false);
    expect(isOwed(alert(100), device(50, null))).toBe(false);
  });

  test("R456: nothing it is done for, and nothing emptied since", () => {
    expect(isOwed(alert(100, ["d"]), device(0, 0))).toBe(false);
    expect(isOwed(alert(100, ["other"]), device(0, 0))).toBe(true);
    expect(isOwed({ ...alert(100), body: "" }, device(0, 0))).toBe(false);
  });
});

test("R457: passes are 5 minutes apart, a second past the clock's", () => {
  const mark = at("2026-11-08T19:00:00Z");
  expect(nextPassIn(mark - 1)).toBe(1001);
  expect(nextPassIn(mark + 1000)).toBe(5 * MINUTE);
  expect(nextPassIn(mark + 1050)).toBe(5 * MINUTE - 50);
  // A timer that fires early still lands past the mark, and the next pass is no nearer for it.
  expect(nextPassIn(mark + 990)).toBe(5 * MINUTE + 10);
  // After the pass at a start, a mark that is near is left out.
  expect(secondPassIn(mark - 500)).toBe(5 * MINUTE + 1500);
  expect(secondPassIn(mark + 1000)).toBe(5 * MINUTE);
  expect(secondPassIn(mark + 2 * MINUTE)).toBe(8 * MINUTE + 1000);
});
