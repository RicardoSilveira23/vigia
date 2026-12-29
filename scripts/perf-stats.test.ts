import { expect, test } from "bun:test";
import {
  COUNT_P95_MS,
  COUNT_RATE,
  exitCode,
  knownArguments,
  MOST_SLOWER,
  machineFactor,
  PAGE_P95_MS,
  pageLimit,
  percentile,
  REFERENCE_WORK_MS,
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

// The heaviest first request, `/?r=12m` with 2,000 pages a day, in ms: 172 where the fixed work took
// 81, and what CI's machines gave for it, from the fastest to the slowest.
const WORK_PER_PAGE = 81 / 172;
const CI_FIRST = [159.1, 183.6, 211.9, 265.2, 292.8, 305.6, 323.0];
const limitWhere = (page: number, misread = 1) =>
  pageLimit(machineFactor(page * WORK_PER_PAGE * misread));

test("R47: a page as fast as ever passes on every machine, one twice as slow fails on every one", () => {
  for (const page of CI_FIRST) {
    expect(page).toBeLessThan(limitWhere(page));
    expect(2 * page).toBeGreaterThan(limitWhere(page));
  }
});

test("R47: that holds when the fixed work reads the machine a fifth too fast or too slow", () => {
  for (const page of CI_FIRST) {
    for (const misread of [0.8, 1.2]) {
      expect(page).toBeLessThan(limitWhere(page, misread));
      expect(2 * page).toBeGreaterThan(limitWhere(page, misread));
    }
  }
});

test("R47: the limit follows the machine from 300 ms up to 1.8 times that, and never leaves it", () => {
  expect(machineFactor(REFERENCE_WORK_MS)).toBe(1);
  expect(machineFactor(REFERENCE_WORK_MS / 2)).toBe(0.5);
  expect(MOST_SLOWER).toBe(1.8);
  expect(pageLimit(0.5)).toBe(300);
  expect(pageLimit(1)).toBe(300);
  expect(pageLimit(1.5)).toBe(450);
  expect(pageLimit(1.8)).toBe(540);
  expect(pageLimit(10)).toBe(540);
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
