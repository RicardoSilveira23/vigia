// Tests that kill the surviving mutants of dates.ts (issue 175). Equivalent survivors, by line:
// 25 `m[4] ?? "00:00"` as "": the hour and minute split of "" reads 0 and 0, as "00:00" does.
// 26 `at.getUTCDate() !== day` made false: a day out of range always moves the month, which the
//    month check on the same line catches.
// 134 and 135 start anchors of formatKey: a value with a prefix is no date for partsOf, so the
//    month, day and moment writers all return it unchanged.
import { describe, expect, test } from "bun:test";
import {
  daySpan,
  formatDay,
  formatDayShort,
  formatMonth,
  formatTime,
  formatWeekday,
  momentSpan,
  timeAs,
  timeDay,
  timeDayShort,
  timeKey,
  timeMoment,
} from "./dates";

const MONTH_NAMES = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
];
const WEEKDAY_NAMES = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

describe("date writing, mutants", () => {
  test("R140: every month is written with its English short name", () => {
    MONTH_NAMES.forEach((name, i) => {
      const month = String(i + 1).padStart(2, "0");
      expect(formatMonth(`2026-${month}`)).toBe(`${name} 2026`);
      expect(formatDayShort(`2026-${month}-15`)).toBe(`15 ${name}`);
    });
  });

  test("R140: every weekday is written with its English short name", () => {
    // 2026-11-08 is a Sunday.
    WEEKDAY_NAMES.forEach((name, i) => {
      expect(formatWeekday(`2026-11-${String(8 + i).padStart(2, "0")}`)).toBe(
        `${name} ${8 + i} Nov`,
      );
    });
  });

  test("R140: a value with text before the date is no date", () => {
    expect(formatDay("x2026-11-11")).toBe("x2026-11-11");
    expect(formatMonth("x2026-11")).toBe("x2026-11");
  });

  test("R140: a date with no time reads midnight", () => {
    expect(formatTime("2026-11-11")).toBe("00:00 UTC");
    expect(String(timeMoment("2026-11-11"))).toBe(
      '<time datetime="2026-11-11">11 Nov 2026, 00:00 UTC</time>',
    );
  });

  test("R140: a month or day that does not exist is no date", () => {
    expect(formatDay("2026-13-01")).toBe("2026-13-01");
    expect(formatDay("2026-00-10")).toBe("2026-00-10");
    expect(formatMonth("2026-13")).toBe("2026-13");
  });

  test("R140: a minute of 59 is a time, 60 is not", () => {
    expect(formatTime("2026-11-11T10:59:00Z")).toBe("10:59 UTC");
    expect(formatTime("2026-11-11T10:60:00Z")).toBe("2026-11-11T10:60:00Z");
    expect(formatTime("2026-11-11T23:30:00Z")).toBe("23:30 UTC");
    expect(formatTime("2026-11-11T24:00:00Z")).toBe("2026-11-11T24:00:00Z");
  });
});

describe("time elements, mutants", () => {
  test("R140: a value that is no date keeps its own text in datetime", () => {
    expect(String(timeDay("not a date"))).toBe('<time datetime="not a date">not a date</time>');
  });

  test("R140: datetime pads the year, month and day, for a month and for a day", () => {
    expect(String(timeAs("0999-03", "March"))).toBe('<time datetime="0999-03">March</time>');
    expect(String(timeDayShort("0999-03-05"))).toBe('<time datetime="0999-03-05">5 Mar</time>');
    expect(String(timeAs("2026-03", "x"))).toBe('<time datetime="2026-03">x</time>');
  });

  test("R140: a moment keeps its minute, a day its day, and text after a month is not a moment", () => {
    expect(String(timeAs("2026-11-11 18:22", "x"))).toBe(
      '<time datetime="2026-11-11T18:22Z">x</time>',
    );
    expect(String(timeAs("2026-01-05;2026-11", "x"))).toBe('<time datetime="2026-01-05">x</time>');
    expect(String(timeAs("2026-11 and 2026-11-11T10:00", "x"))).toBe(
      '<time datetime="2026-11-01">x</time>',
    );
  });

  test("R140: a key is written in its own form, in a time element", () => {
    expect(String(timeKey("2026-11"))).toBe('<time datetime="2026-11">Nov 2026</time>');
    expect(String(timeKey("2026-11-11"))).toBe('<time datetime="2026-11-11">11 Nov 2026</time>');
    expect(String(timeKey("2026-11-11T04:00:00Z"))).toBe(
      '<time datetime="2026-11-11T04:00Z">11 Nov 2026, 04:00 UTC</time>',
    );
  });
});

describe("spans, mutants", () => {
  test("R96: a span with an end that is no date still writes both ends", () => {
    expect(String(daySpan("garbage", "2026-11-11"))).toBe(
      '<time datetime="garbage">garbage</time> to <time datetime="2026-11-11">11 Nov 2026</time>',
    );
    expect(String(daySpan("2026-11-11", "garbage"))).toBe(
      '<time datetime="2026-11-11">11 Nov 2026</time> to <time datetime="garbage">garbage</time>',
    );
    expect(String(daySpan("2026-11-10", "2026-11-11"))).toBe(
      '<time datetime="2026-11-10">10 Nov</time> to <time datetime="2026-11-11">11 Nov 2026</time>',
    );
  });

  test("R96: a moment span with an end that is no date writes each end as a moment", () => {
    const good = '<time datetime="2026-11-22T19:00Z">22 Nov 2026, 19:00 UTC</time>';
    expect(String(momentSpan("garbage", "2026-11-22T19:00:00Z"))).toBe(
      `<time datetime="garbage">garbage</time> to ${good}`,
    );
    expect(String(momentSpan("2026-11-22T19:00:00Z", "garbage"))).toBe(
      `${good} to <time datetime="garbage">garbage</time>`,
    );
    expect(String(momentSpan("a", "b"))).toBe(
      '<time datetime="a">a</time> to <time datetime="b">b</time>',
    );
  });
});
