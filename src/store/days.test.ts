import { describe, expect, test } from "bun:test";
import { dayNumber, dayOfHour, dayString, hourIndex, isTimeZone, localDay } from "./days";

describe("days", () => {
  test("R35: day strings and day numbers convert both ways", () => {
    expect(dayNumber("1970-01-01")).toBe(0);
    expect(dayString(dayNumber("2028-02-29"))).toBe("2028-02-29");
    expect(() => dayNumber("2026-02-30")).toThrow(RangeError);
    expect(() => dayNumber("26-1-1")).toThrow(RangeError);
  });

  test("R24: an instant's day follows the time zone, across a daylight-saving change", () => {
    const at = Date.UTC(2026, 2, 29, 23, 30);
    expect(localDay(at, "UTC")).toBe("2026-03-29");
    expect(localDay(at, "Europe/Lisbon")).toBe("2026-03-30");
    expect(localDay(Date.UTC(2026, 0, 29, 23, 30), "Europe/Lisbon")).toBe("2026-01-29");
    expect(localDay(Date.UTC(2026, 5, 2, 3, 59), "America/New_York")).toBe("2026-06-01");
    expect(localDay(Date.UTC(2026, 5, 2, 4, 0), "America/New_York")).toBe("2026-06-02");
  });

  test("R35: an hour counts for the day its start falls on", () => {
    // 18:00 UTC is 23:30 in Kolkata: the hour runs past midnight but starts on the 1st.
    const hour = hourIndex(Date.UTC(2026, 5, 1, 18, 45));
    expect(dayString(dayOfHour(hour, "Asia/Kolkata"))).toBe("2026-06-01");
    expect(dayString(dayOfHour(hour + 1, "Asia/Kolkata"))).toBe("2026-06-02");
  });

  test("R24: only known time zones are accepted", () => {
    expect(isTimeZone("Europe/Lisbon")).toBe(true);
    expect(isTimeZone("Nowhere/Place")).toBe(false);
  });
});
