// Mutation survivors of watched-rules.ts that are equivalent (no observable difference):
// - 39:36 and 39:52 ConditionalExpression (`status < 200`, `status > 599` to false): a status
//   outside 200..599 indexes outside the class list, which gives undefined anyway.
// - 94:7 ConditionalExpression and LogicalOperator, 95:7 ConditionalExpression: the last block and
//   its first chunk are both undefined or both defined, so either guard alone decides.
import { describe, expect, test } from "bun:test";
import { dayKey } from "./store";
import { neededChunks, statusClass } from "./watched-rules";
import { type Chunk, DAY_MS } from "./window";

const day = (iso: string) => Date.parse(`${iso}T00:00:00Z`);
const chunks = (from: string, count: number): Chunk[] =>
  Array.from({ length: count }, (_, i) => ({
    start: new Date(day(from) + i * DAY_MS),
    end: new Date(day(from) + (i + 1) * DAY_MS),
  }));
const isoDays = (list: readonly Chunk[]) => list.map((c) => c.start.toISOString().slice(0, 10));
const KEY = "example.com/p";

describe("statusClass", () => {
  test("R9: a status that is not a whole number is not counted", () => {
    expect(statusClass(200.5)).toBeUndefined();
    expect(statusClass(404.9)).toBeUndefined();
  });
});

describe("neededChunks", () => {
  const all = chunks("2024-01-10", 6);
  const existing = new Set(all.map((c) => dayKey(KEY, c.start.toISOString().slice(0, 10))));

  test("R11: without a replaced period only the days with no marker are needed", () => {
    expect(neededChunks({ chunks: all, replace: undefined, key: KEY, existing })).toEqual([]);
    const some = new Set(existing);
    some.delete(dayKey(KEY, "2024-01-12"));
    expect(
      isoDays(neededChunks({ chunks: all, replace: undefined, key: KEY, existing: some })),
    ).toEqual(["2024-01-12"]);
  });

  test("R12: the replaced period ends before its end day, and older marked days are not needed", () => {
    const replace = { start: new Date(day("2024-01-12")), end: new Date(day("2024-01-14")) };
    expect(isoDays(neededChunks({ chunks: all, replace, key: KEY, existing }))).toEqual([
      "2024-01-12",
      "2024-01-13",
    ]);
  });
});
