// Tests that kill the surviving mutants of range.ts (issue 175). Equivalent survivors, by line:
// 74:13 `>` as `>=` after the earliest-data step: a span of exactly MAX_SPAN_DAYS is cut to the
//    same start, end minus MAX_SPAN_DAYS, as it already has.
// 115:48 `""` as another text in shiftDay: either text is no calendar date, so the result is null.
// 134:9 to 134:37 the `from`/`to` undefined guard of a custom step: with a date missing the length is
//    NaN, every shiftDay is null, and custom() returns null, the guard's own answer.
// 139:11 `to === null` made false (a later step of a custom range): the next line, `to > today`,
//    is false for null, and custom() returns null for it.
// 141:11 `to > today` as `>=`: for a step that lands on today both branches give the same dates.
// 146:12, 146:27 and 146:12 (`||` as `&&`, each side made false): custom() returns null when
//    either date is null, so the guard before it changes no result.
// 151:9 `query.end === undefined` made false: shiftDay then reads "undefined" as a date, gets
//    null and line 153 returns null, the same answer.
// 166:10, 166:27 the null guards of custom(): its callers hand it a null only after their own
//    guard (line 146) or never (lines 141 and 142 stay inside four-digit years).
import { describe, expect, test } from "bun:test";
import { DAY_MS } from "../collection/window";
import { resolveRange, stepRange } from "./range";
import { parseQuery, type Query } from "./rules";

const NOW = new Date("2024-01-15T12:00:00Z");
type Ok = Extract<Query, { ok: true }>;

function query(overrides: Partial<Ok>): Ok {
  return {
    ok: true,
    range: "30d",
    from: undefined,
    to: undefined,
    end: undefined,
    tab: "traffic",
    measure: "visits",
    grain: "day",
    page: undefined,
    ...overrides,
  };
}

function parse(search: string): Ok {
  const parsed = parseQuery(new URLSearchParams(search));
  if (!parsed.ok) throw new Error("bad query in test");
  return parsed;
}

const day = (iso: string) => new Date(`${iso}T00:00:00Z`);
const plusDays = (iso: string, days: number) =>
  new Date(day(iso).getTime() + days * DAY_MS).toISOString().slice(0, 10);

describe("range with an end day, mutants", () => {
  test("R334: an end day sets no bound on the range all", () => {
    const resolved = resolveRange(
      query({ range: "all", end: "2024-01-10" }),
      NOW,
      day("2023-06-01"),
    );
    expect(resolved.start.toISOString()).toBe("2023-06-01T00:00:00.000Z");
    expect(resolved.end.toISOString()).toBe("2024-01-01T00:00:00.000Z");
    expect(resolved.previous).toBeNull();
  });

  test("R31: an end day sets no bound on a custom range", () => {
    const resolved = resolveRange(
      query({ range: "custom", from: "2023-12-01", to: "2023-12-10", end: "2024-01-10" }),
      NOW,
      null,
    );
    expect(resolved.start.toISOString()).toBe("2023-12-01T00:00:00.000Z");
    expect(resolved.end.toISOString()).toBe("2023-12-11T00:00:00.000Z");
  });
});

describe("a very long custom range, mutants", () => {
  const from = "2000-01-01";
  const toFor = (days: number) => plusDays(from, days - 1);

  test("R31: a range of exactly 3650 days is kept whole, whatever the oldest data", () => {
    const resolved = resolveRange(
      query({ range: "custom", from, to: toFor(3650) }),
      NOW,
      day("2005-01-01"),
    );
    expect(resolved.start.toISOString()).toBe("2000-01-01T00:00:00.000Z");
  });

  test("R31: a range of 3651 days starts at the oldest data when that is later", () => {
    const resolved = resolveRange(
      query({ range: "custom", from, to: toFor(3651) }),
      NOW,
      day("2005-01-01"),
    );
    expect(resolved.start.toISOString()).toBe("2005-01-01T00:00:00.000Z");
  });

  test("R31: a short range keeps its own start even when the oldest data is later", () => {
    const resolved = resolveRange(
      query({ range: "custom", from: "2023-12-01", to: "2023-12-10" }),
      NOW,
      day("2023-12-05"),
    );
    expect(resolved.start.toISOString()).toBe("2023-12-01T00:00:00.000Z");
  });

  test("R31: data that starts at or after the end of a long range cuts the range instead", () => {
    const to = "2020-01-01";
    const end = new Date(day(to).getTime() + DAY_MS);
    const cut = new Date(end.getTime() - 3650 * DAY_MS).toISOString();
    // The oldest data begins on the day the range ends.
    const atEnd = resolveRange(query({ range: "custom", from, to }), NOW, end);
    expect(atEnd.start.toISOString()).toBe(cut);
    // The oldest data begins after the range.
    const after = resolveRange(query({ range: "custom", from, to }), NOW, day("2030-01-01"));
    expect(after.start.toISOString()).toBe(cut);
  });
});

describe("stepping at the edge of four-digit years, mutants", () => {
  test("R70: a later step of a named range past year 9999 is inert", () => {
    expect(stepRange(parse("range=30d&end=9999-12-25"), NOW, "later", null)).toBeNull();
  });

  test("R70: an earlier step of a named range before year 100 is inert", () => {
    expect(
      stepRange(parse("range=30d&end=0100-01-10"), NOW, "earlier", day("0001-01-01")),
    ).toBeNull();
  });
});
