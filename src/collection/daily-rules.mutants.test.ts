// Mutation survivors of daily-rules.ts that are equivalent (no observable difference):
// - 31:25 EqualityOperator `day <= today` to `day < today`: today is always in `wanted` already.
// - 45:5 and 45:34 ConditionalExpression, 45:5 LogicalOperator (`||` to `&&`): the first and the
//   last recent chunk are both undefined or both defined, so either guard alone decides.
// - 58:7 EqualityOperator `<=` to `<` and ConditionalExpression `false`: the long path cuts at
//   512 code points and makes the string well formed too, so it returns the same string.
// - 79:91 StringLiteral (`?? ""`): `split(..., 1)[0]` is never undefined.
// - 133:49 EqualityOperator `a.value <= b.value`: merged values are distinct, so two values never
//   compare equal.
// - 133:74 ConditionalExpression `true` and `false`, EqualityOperator `>=` and `<=` (the `>` test
//   of the tie-break): the sort only acts on a negative result, asking it as (later, earlier), so
//   0 and 1 move nothing. Tried with permutations of four and sixty values: no difference.
import { describe, expect, test } from "bun:test";
import { capBreakdown, type Entry, NONE, planDays, referrerHost } from "./daily-rules";
import { dayKey } from "./store";
import { DAY_MS } from "./window";

const NOW = new Date("2024-01-15T12:00:00Z");
const OLDEST = new Date("2023-12-15T13:00:00Z");
const SITES = ["example.com"];

const entry = (value: string, requests: number, sampled = false): Entry => ({
  value,
  requests,
  sampled,
});

describe("planDays", () => {
  test("R12: the replaced period starts at yesterday even when an older day is planned", () => {
    const existing = new Set<string>();
    for (
      let d = Date.parse("2023-12-16T00:00:00Z");
      d <= Date.parse("2024-01-15T00:00:00Z");
      d += DAY_MS
    ) {
      existing.add(dayKey("example.com", new Date(d).toISOString().slice(0, 10)));
    }
    existing.delete(dayKey("example.com", "2024-01-10"));
    const plan = planDays({ now: NOW, oldest: OLDEST, sites: SITES, existing });
    expect(plan.chunks.map((c) => c.start.toISOString().slice(0, 10))).toEqual([
      "2024-01-10",
      "2024-01-14",
      "2024-01-15",
    ]);
    expect(plan.replace?.start.toISOString()).toBe("2024-01-14T00:00:00.000Z");
    expect(plan.replace?.end.toISOString()).toBe("2024-01-16T00:00:00.000Z");
  });
});

describe("referrerHost", () => {
  test("R18: an empty referrer is keyed as the text (none)", () => {
    expect(NONE).toBe("(none)");
    expect(referrerHost("")).toBe("(none)");
  });

  test("R18: a scheme is stripped only at the start, never from the middle of the value", () => {
    expect(referrerHost("user@example.com://x")).toBe("example.com");
  });
});

describe("capBreakdown", () => {
  test("R5: equal counts rank by value, whatever the input order", () => {
    const values = ["a", "b", "c", "d"];
    const orders = [values, [...values].reverse(), ["c", "a", "d", "b"], ["b", "d", "a", "c"]];
    for (const order of orders) {
      const capped = capBreakdown(
        order.map((v) => entry(v, 5)),
        4,
      );
      expect(capped.kept.map((e) => e.value)).toEqual(values);
    }
  });

  test("R20: without a total, the day is sampled when any kept value is, and not otherwise", () => {
    expect(capBreakdown([entry("a", 2), entry("b", 1, true)], 5).sampled).toBe(true);
    expect(capBreakdown([entry("a", 2), entry("b", 1)], 5).sampled).toBe(false);
  });
});
