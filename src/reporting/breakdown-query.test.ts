import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { dayIso } from "../collection/store";
import { DAY_MS } from "../collection/window";
import type { BreakdownSpec } from "./read-store";
import { type BreakdownSeed, breakdownDays, seedBreakdown } from "./seed";
import { type Fixture, fixture } from "./test-support";

// The list read of a long range (300 days and more) goes through another index than a short one.
// These tests read both sides of that cut, with and without days that are not complete.

const SITE = "example.com";
const START = Date.parse("2023-01-01T00:00:00Z");
const SPANS = [119, 120, 400] as const;

let fx: Fixture;
beforeEach(() => {
  fx = fixture();
});
afterEach(() => fx.close());

function range(span: number) {
  const from = new Date(START);
  const to = new Date(START + span * DAY_MS);
  return { from, to, fromDay: dayIso(from), toDay: dayIso(to) };
}

/** Seeds one source over `span` days, leaving the days at these offsets incomplete. */
function seed(
  breakdown: string,
  span: number,
  values: BreakdownSeed["values"],
  incompleteAt: readonly number[],
  extra: Partial<BreakdownSeed> = {},
) {
  const { from, to } = range(span);
  const days = breakdownDays({ site: SITE, breakdown, from, to, values });
  seedBreakdown(fx.store, {
    site: SITE,
    breakdown,
    from,
    to,
    values,
    incompleteDays: incompleteAt.map((i) => days[i] ?? ""),
    ...extra,
  });
}

function read(span: number, spec: BreakdownSpec) {
  const { fromDay, toDay } = range(span);
  return fx.reading.breakdown(SITE, fromDay, toDay, spec);
}

const EDGE = (limit: number): BreakdownSpec => ({
  edge: "path",
  browser: "browser_path",
  rank: "edge",
  limit,
});

for (const span of SPANS) {
  for (const incomplete of [[], [3, span - 2]] as const) {
    const complete = span - incomplete.length;
    const label = `${span} days, ${incomplete.length === 0 ? "all complete" : "two incomplete"}`;

    describe(`breakdown query, ${label}`, () => {
      test(`R32: the top values are summed over the complete days, the rest and the stored other row are other (${label})`, () => {
        const values = Array.from({ length: 10 }, (_, i) => ({
          value: `/p${i}`,
          perDay: 100 - i * 10,
        }));
        seed("path", span, values, incomplete, { otherPerDay: 7 });
        const result = read(span, EDGE(4));
        expect(result.edge).toEqual({ complete, sampled: false });
        expect(result.browser).toEqual({ complete: 0, sampled: false });
        expect(result.rows).toEqual(
          values
            .slice(0, 4)
            .map((v) => ({ value: v.value, edge: v.perDay * complete, browser: null })),
        );
        const rest = values.slice(4).reduce((sum, v) => sum + v.perDay, 0) + 7;
        expect(result.other).toEqual({ edge: rest * complete, browser: null });
      });

      test(`R32: values tied at the cut are kept in the order of their bytes (${label})`, () => {
        // "é" (two bytes in UTF-8) sorts after "z"; the lone "z" leads, then a, b, c tie.
        const values = [
          { value: "é", perDay: 10 },
          { value: "c", perDay: 10 },
          { value: "a", perDay: 10 },
          { value: "z", perDay: 50 },
          { value: "b", perDay: 10 },
        ];
        seed("path", span, values, incomplete);
        const result = read(span, EDGE(3));
        expect(result.rows.map((r) => r.value)).toEqual(["z", "a", "b"]);
        expect(result.other).toEqual({ edge: 20 * complete, browser: null });
        expect(read(span, EDGE(5)).rows.map((r) => r.value)).toEqual(["z", "a", "b", "c", "é"]);
      });

      test(`R32: a source with fewer values than the limit lists them all and has no other row (${label})`, () => {
        seed("path", span, [{ value: "/only", perDay: 3 }], incomplete);
        const result = read(span, EDGE(50));
        expect(result.rows).toEqual([{ value: "/only", edge: 3 * complete, browser: null }]);
        expect(result.other).toBeNull();
      });

      test(`R32: a value only the other source holds is counted as null for the first and left in its other (${label})`, () => {
        seed(
          "path",
          span,
          [
            { value: "/a", perDay: 10 },
            { value: "/b", perDay: 5 },
          ],
          incomplete,
        );
        seed(
          "browser_path",
          span,
          [
            { value: "/a", perDay: 2 },
            { value: "/c", perDay: 1 },
          ],
          incomplete,
        );
        const byEdge = read(span, EDGE(2));
        expect(byEdge.rows).toEqual([
          { value: "/a", edge: 10 * complete, browser: 2 * complete },
          { value: "/b", edge: 5 * complete, browser: null },
        ]);
        expect(byEdge.other).toEqual({ edge: 0, browser: 1 * complete });
        const byBrowser = read(span, { ...EDGE(2), rank: "browser" });
        expect(byBrowser.rows).toEqual([
          { value: "/a", edge: 10 * complete, browser: 2 * complete },
          { value: "/c", edge: null, browser: 1 * complete },
        ]);
        expect(byBrowser.other).toEqual({ edge: 5 * complete, browser: 0 });
      });
    });
  }
}
