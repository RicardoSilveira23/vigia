// Mutation survivors of zone-daily-rules.ts that are equivalent (no observable difference):
// - 31:10 EqualityOperator `<` to `<=`: at equal times both branches give the same day.
// - 65:7 ConditionalExpression (`earliest === undefined` to false): with no returned day,
//   `day >= undefined` is false for every day, so the result is empty anyway.
import { describe, expect, test } from "bun:test";
import { type ZoneTotals, zoneRows } from "./zone-daily-rules";

const totals = (requests: number): ZoneTotals => ({
  requests,
  pageViews: 0,
  bytes: 0,
  cachedRequests: 0,
  uniques: 0,
});

describe("zone rows", () => {
  test("R10: the first returned day is the earliest, whatever order the days came in", () => {
    const returned = new Map([
      ["2024-01-14", totals(2)],
      ["2024-01-12", totals(1)],
    ]);
    const rows = zoneRows({
      needed: ["2024-01-11", "2024-01-12", "2024-01-13", "2024-01-14"],
      returned,
      today: "2024-01-15",
    });
    expect(rows.map((r) => r.day)).toEqual(["2024-01-12", "2024-01-13", "2024-01-14"]);
  });
});
