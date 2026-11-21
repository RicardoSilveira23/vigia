import { describe, expect, test } from "bun:test";
import { firstDay, neededDays, zoneRows } from "./zone-daily-rules";

const NOW = new Date("2024-01-15T12:00:00Z");
const iso = (s: string) => new Date(`${s}T00:00:00Z`);

describe("first day", () => {
  test("R10: the first day is the first whole UTC day at or after the oldest hour", () => {
    expect(firstDay(new Date("2023-12-16T10:00:00Z"), NOW)).toEqual(iso("2023-12-17"));
    expect(firstDay(new Date("2023-12-16T00:00:00Z"), NOW)).toEqual(iso("2023-12-16"));
  });

  test("R10: the first day is never more than 365 days counting today", () => {
    expect(firstDay(new Date("2020-01-01T00:00:00Z"), NOW)).toEqual(iso("2023-01-16"));
    // Near midnight too: the span stays at 365 days.
    expect(firstDay(new Date("2020-01-01T00:00:00Z"), new Date("2024-01-15T00:30:00Z"))).toEqual(
      iso("2023-01-16"),
    );
  });
});

describe("needed days", () => {
  const first = iso("2024-01-10");

  test("R11: with nothing stored every day from the first to today is needed", () => {
    expect(neededDays({ first, now: NOW, complete: new Set() })).toEqual([
      "2024-01-10",
      "2024-01-11",
      "2024-01-12",
      "2024-01-13",
      "2024-01-14",
      "2024-01-15",
    ]);
  });

  test("R12: with every older day whole only yesterday and today are needed", () => {
    const complete = new Set([
      "2024-01-10",
      "2024-01-11",
      "2024-01-12",
      "2024-01-13",
      "2024-01-14",
    ]);
    expect(neededDays({ first, now: NOW, complete })).toEqual(["2024-01-14", "2024-01-15"]);
  });

  test("R11: a day missing from the store is needed, a whole one is not", () => {
    const complete = new Set(["2024-01-10", "2024-01-12", "2024-01-13"]);
    expect(neededDays({ first, now: NOW, complete })).toEqual([
      "2024-01-11",
      "2024-01-14",
      "2024-01-15",
    ]);
  });

  test("R10: a history of today only needs today", () => {
    expect(neededDays({ first: iso("2024-01-15"), now: NOW, complete: new Set() })).toEqual([
      "2024-01-15",
    ]);
  });
});

describe("rows", () => {
  const totals = { requests: 5, pageViews: 3, bytes: 7, cachedRequests: 2, uniques: 1 };
  const zero = { requests: 0, pageViews: 0, bytes: 0, cachedRequests: 0, uniques: 0 };

  test("R10: today is not whole, every earlier day is", () => {
    const rows = zoneRows({
      needed: ["2024-01-14", "2024-01-15"],
      returned: new Map([
        ["2024-01-14", totals],
        ["2024-01-15", totals],
      ]),
      today: "2024-01-15",
    });
    expect(rows.map((r) => [r.day, r.complete])).toEqual([
      ["2024-01-14", true],
      ["2024-01-15", false],
    ]);
  });

  test("R10: a quiet day after the first returned one is stored as zeros", () => {
    const rows = zoneRows({
      needed: ["2024-01-13", "2024-01-14", "2024-01-15"],
      returned: new Map([
        ["2024-01-13", totals],
        ["2024-01-15", totals],
      ]),
      today: "2024-01-15",
    });
    expect(rows[1]).toEqual({ day: "2024-01-14", ...zero, complete: true });
  });

  test("R10: a day before the first returned one is not stored", () => {
    const rows = zoneRows({
      needed: ["2024-01-12", "2024-01-13", "2024-01-14"],
      returned: new Map([["2024-01-14", totals]]),
      today: "2024-01-15",
    });
    expect(rows.map((r) => r.day)).toEqual(["2024-01-14"]);
  });

  test("R10: an answer without rows stores nothing", () => {
    expect(zoneRows({ needed: ["2024-01-15"], returned: new Map(), today: "2024-01-15" })).toEqual(
      [],
    );
  });
});
