import { describe, expect, test } from "bun:test";
import {
  exitCode,
  overBudget,
  P95_BUDGET_MS,
  percentile,
  RENDER_RANGES,
  renderOverBudget,
  shouldGate,
} from "./perf-stats";
import { compareBytes } from "./reporting/read-store";

describe("perf harness", () => {
  test("R46: the percentile is the nearest rank of the sorted sample", () => {
    const samples = Array.from({ length: 50 }, (_, i) => 50 - i);
    expect(percentile(samples, 50)).toBe(25);
    expect(percentile(samples, 95)).toBe(48);
    expect(percentile(samples, 100)).toBe(50);
    expect(percentile([], 95)).toBeNaN();
  });

  test("R46: a page passes at 300 ms at p95 and fails above, and an empty sample fails", () => {
    const fast = Array.from({ length: 50 }, () => 10);
    const slow = [...fast.slice(0, 47), 301, 301, 301];
    const page = (route: string, samples: number[]) => ({ route, range: "30d", samples, bytes: 1 });
    expect(P95_BUDGET_MS).toBe(300);
    expect(overBudget([page("/", fast)])).toEqual([]);
    expect(overBudget([page("/", fast), page("/slow", slow)]).map((r) => r.route)).toEqual([
      "/slow",
    ]);
    expect(overBudget([page("/empty", [])]).length).toBe(1);
  });

  test("R288: every range the run measures is held to the budget, 12 months and all included", () => {
    const slow = Array.from({ length: 50 }, () => 900);
    const at = (range: string) => ({ route: "/site/example.com", range, samples: slow, bytes: 1 });
    const ranges = ["7d", "30d", "90d", "-", "12m", "all"];
    expect(overBudget(ranges.map(at)).map((r) => r.range)).toEqual(ranges);
  });

  test("R46: a page rendered with none kept is held to the budget at 30 and 90 days and without a range", () => {
    const slow = Array.from({ length: 50 }, () => 900);
    const at = (range: string) => ({ route: "/site/example.com", range, samples: slow, bytes: 1 });
    expect(RENDER_RANGES).toEqual(["30d", "90d", "-"]);
    const ranges = ["7d", "30d", "90d", "-", "12m", "all"];
    expect(renderOverBudget(ranges.map(at)).map((r) => r.range)).toEqual(["30d", "90d", "-"]);
    const fast = Array.from({ length: 50 }, () => 10);
    expect(renderOverBudget([{ route: "/", range: "30d", samples: fast, bytes: 1 }])).toEqual([]);
  });

  test("R46: the budget gates in CI, with --gate or with VIGIA_PERF_GATE=1, and only reports elsewhere", () => {
    expect(shouldGate({}, [])).toBe(false);
    expect(shouldGate({ CI: "false" }, [])).toBe(false);
    expect(shouldGate({ CI: "true" }, [])).toBe(true);
    expect(shouldGate({ CI: "1" }, [])).toBe(true);
    expect(shouldGate({}, ["--gate"])).toBe(true);
    expect(shouldGate({ VIGIA_PERF_GATE: "1" }, [])).toBe(true);
    expect(shouldGate({ VIGIA_PERF_GATE: "0" }, [])).toBe(false);
  });

  test("R46: the exit code is 1 only for pages over budget in a gating run", () => {
    expect(exitCode(2, true)).toBe(1);
    expect(exitCode(0, true)).toBe(0);
    expect(exitCode(2, false)).toBe(0);
    expect(exitCode(0, false)).toBe(0);
  });
});

describe("query ordering", () => {
  test("R46: values tie in the order of their UTF-8 bytes, as the sort in the store compares them", () => {
    const samples = ["", "a", "ab", "b", "é", "\uE000", "\uFFFD", "\u{1F600}", "\u{10000}", "z"];
    for (const x of samples) {
      for (const y of samples) {
        const expected = Math.sign(Buffer.compare(Buffer.from(x), Buffer.from(y)));
        expect(Math.sign(compareBytes(x, y))).toBe(expected);
      }
    }
  });
});
