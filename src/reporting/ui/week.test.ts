import { describe, expect, test } from "bun:test";
import { weekCard } from "./week";

const card = (days: number[], weeks = 8) => weekCard({ days, weeks }).join("");
const all = (text: string, pattern: RegExp) => [...text.matchAll(pattern)].map((m) => m[1]);

describe("a usual week", () => {
  test("R540a: has a bar a day from Monday, as high as its part of the highest", () => {
    const text = card([50.4, 46, 100, 25, 0, 10, 12.6]);
    expect(all(text, /<b>([^<]*)</g)).toEqual(["50", "46", "100", "25", "0", "10", "13"]);
    expect(all(text, /<svg height="([^"]*)"/g)).toEqual([
      "50.4%",
      "46%",
      "100%",
      "25%",
      "0%",
      "10%",
      "12.6%",
    ]);
    expect(all(text, /<small aria-hidden="true">([^<]*)</g)).toEqual([
      "Mon",
      "Tue",
      "Wed",
      "Thu",
      "Fri",
      "Sat",
      "Sun",
    ]);
  });

  test("R540a: says the weeks it is of; a site too new has none", () => {
    expect(card([1, 1, 1, 1, 1, 1, 1])).toContain(">Average, last 8 weeks<");
    expect(card([1, 1, 1, 1, 1, 1, 1], 3)).toContain(">Average, last 3 weeks<");
    expect(weekCard(null)).toEqual([]);
  });

  test("R540a: a mean under 10 has a decimal, so that few visits do not read as none", () => {
    const text = card([0.375, 2.5, 9.94, 9.96, 1, 0.96, 3]);
    expect(all(text, /<b>([^<]*)</g)).toEqual(["0.4", "2.5", "9.9", "10", "1", "1", "3"]);
  });

  test("R517: a day is spoken by its name with its figure in full", () => {
    const text = card([142_300.4, 99_999, 1, 2.5, 0, 0, 0]);
    expect(all(text, /<b>([^<]*)</g).slice(0, 2)).toEqual(["142K", "99,999"]);
    expect(all(text, /<span class="sr">([^<]*)</g)).toEqual([
      "Monday, 142,300 visits",
      "Tuesday, 99,999 visits",
      "Wednesday, 1 visit",
      "Thursday, 2.5 visits",
      "Friday, 0 visits",
      "Saturday, 0 visits",
      "Sunday, 0 visits",
    ]);
  });

  test("R531: each day carries the number a date has in UTC, for the script to find it by", () => {
    const names = all(card([1, 1, 1, 1, 1, 1, 1]), /data-weekday="(\d)"/g);
    // 14 December 2026 was a Monday.
    const dates = Array.from({ length: 7 }, (_, i) => new Date(Date.UTC(2026, 11, 14 + i)));
    expect(names).toEqual(dates.map((date) => String(date.getUTCDay())));
  });
});
