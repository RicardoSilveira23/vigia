import { expect, test } from "bun:test";
import {
  COUNT_P95_MS,
  COUNT_RATE,
  exitCode,
  knownArguments,
  PAGE_P95_MS,
  percentile,
  shouldGate,
} from "./perf-stats";

test("R47, R26: the budgets are 300 ms a page and 5 ms a hit at 200 hits a second", () => {
  expect(PAGE_P95_MS).toBe(300);
  expect(COUNT_P95_MS).toBe(5);
  expect(COUNT_RATE).toBe(200);
});

test("R47: p95 is the nearest-rank percentile, whatever the order", () => {
  const samples = Array.from({ length: 100 }, (_, i) => 100 - i);
  expect(percentile(samples, 95)).toBe(95);
  expect(percentile(samples, 50)).toBe(50);
  expect(percentile([7], 95)).toBe(7);
  expect(percentile([], 95)).toBe(Number.POSITIVE_INFINITY);
});

test("R47: the run gates in CI or with --gate, and reports elsewhere", () => {
  expect(shouldGate({ CI: "true" }, [])).toBe(true);
  expect(shouldGate({}, ["--gate"])).toBe(true);
  expect(shouldGate({}, [])).toBe(false);
  expect(shouldGate({ CI: "" }, [])).toBe(false);
  expect(shouldGate({ CI: "false" }, [])).toBe(false);
  expect(exitCode(1, true)).toBe(1);
  expect(exitCode(1, false)).toBe(0);
  expect(exitCode(0, true)).toBe(0);
});

test("R47: only --gate is taken", () => {
  expect(knownArguments([])).toBe(true);
  expect(knownArguments(["--gate"])).toBe(true);
  expect(knownArguments(["--update"])).toBe(false);
});
