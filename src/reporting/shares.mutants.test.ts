// Mutation survivors of shares.ts that are equivalent (no observable difference):
// - 50:15 ConditionalExpression `rest > 0` to true, and EqualityOperator `rest >= 0`: an "Other"
//   part with nothing in it rounds to 0% and is left out of the bar either way.
// - 29:40 ArithmeticOperator `a.i - b.i` to `a.i + b.i`: the parts reach the sort already in index
//   order and the sort is stable, so a tie is a positive result (earlier stays first) either way.
//   Tried for 3 to 100 parts with ties: no difference.
import { describe, expect, test } from "bun:test";
import { percentages, toShares } from "./shares";

describe("shares", () => {
  test("R163: parts with equal remainders take the spare points earliest first", () => {
    expect(percentages([1, 1, 1, 1, 1, 1, 1])).toEqual([15, 15, 14, 14, 14, 14, 14]);
    expect(percentages([1, 1, 1, 1, 1, 1, 1, 1, 1])).toEqual([12, 11, 11, 11, 11, 11, 11, 11, 11]);
  });

  test("R163: parts beyond the fourth fold into an Other that was not in the input", () => {
    const shares = toShares([
      { label: "A", n: 50 },
      { label: "B", n: 20 },
      { label: "C", n: 10 },
      { label: "D", n: 10 },
      { label: "E", n: 6 },
      { label: "F", n: 4 },
    ]);
    expect(shares).toEqual([
      { label: "A", n: 50, pct: 50 },
      { label: "B", n: 20, pct: 20 },
      { label: "C", n: 10, pct: 10 },
      { label: "D", n: 10, pct: 10 },
      { label: "Other", n: 10, pct: 10 },
    ]);
  });

  test("R163: an Other in the input counts in full toward the folded Other", () => {
    expect(
      toShares([
        { label: "A", n: 50 },
        { label: "B", n: 30 },
        { label: "Other", n: 20 },
      ]),
    ).toEqual([
      { label: "A", n: 50, pct: 50 },
      { label: "B", n: 30, pct: 30 },
      { label: "Other", n: 20, pct: 20 },
    ]);
  });

  test("R163: a part that rounds to 0% is not in the result", () => {
    expect(
      toShares([
        { label: "Desktop", n: 998 },
        { label: "Other", n: 2 },
      ]),
    ).toStrictEqual([{ label: "Desktop", n: 998, pct: 100 }]);
  });
});
