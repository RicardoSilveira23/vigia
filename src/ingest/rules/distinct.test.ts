import { expect, test } from "bun:test";
import { capDistinct } from "./distinct";
import { DISTINCT_LIMITS } from "./drop";

test("R21: the 2,001st distinct page counts under Other, a known one does not", () => {
  const known = new Set<string>();
  for (let i = 0; i < DISTINCT_LIMITS.pages; i += 1) {
    const value = capDistinct(known, `/p${i}`, DISTINCT_LIMITS.pages);
    expect(value).toBe(`/p${i}`);
    known.add(value);
  }
  expect(known.size).toBe(2000);
  expect(capDistinct(known, "/p2000", DISTINCT_LIMITS.pages)).toBe("Other");
  expect(capDistinct(known, "/p0", DISTINCT_LIMITS.pages)).toBe("/p0");
});

test("R21: the limits are 2,000 pages, 500 referrers and 100 campaigns", () => {
  expect(DISTINCT_LIMITS).toEqual({ pages: 2000, referrers: 500, campaigns: 100 });
  const known = new Set(Array.from({ length: 100 }, (_, i) => `c${i}`));
  expect(capDistinct(known, "c100", DISTINCT_LIMITS.campaigns)).toBe("Other");
});
