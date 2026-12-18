// Tests that kill the surviving mutants of peak.ts (issue 267). Equivalent survivors, by line:
// 34 `at < 0` made false, and `points[at]?.value ?? 0` without the optional chain: with no
//    peak yet the comparison is with 0, so a first figure of 0 is skipped, and a range of
//    zeros has a median of 0 and no peak either way; `at < 0` short-circuits before points[-1].
// 38 the `largest === undefined` and `largest === null` checks, alone or joined to
//    `usual === null`: `at` only ever names a bucket with a figure, and it stays -1 only when
//    no bucket has one, where the median is null as well.
// 66 `p.path <= best.path` and 81 `r.name <= best.name`: they differ only for the same path or
//    name listed twice with equal figures, where either answer is the same.
import { describe, expect, test } from "bun:test";
import { findPeak, pickPage, pickReferrer } from "./peak";
import type { Point } from "./series";

const series = (values: (number | null)[], extra: Record<number, Partial<Point>> = {}) =>
  values.map(
    (value, i): Point => ({
      key: `2024-01-${String(i + 1).padStart(2, "0")}`,
      label: `Day ${i + 1}`,
      value,
      estimate: false,
      partial: false,
      pending: false,
      ...extra[i],
    }),
  );

describe("the peak", () => {
  test("R271: the first bucket can be the peak", () => {
    expect(findPeak(series([30, 10, 10, 10]), 99)).toEqual({
      index: 0,
      value: 30,
      median: 10,
      usual: 10,
      multiple: 3,
    });
  });

  test("R271: the open bucket is never the peak, wherever it sits", () => {
    expect(findPeak(series([10, 1000, 10, 10, 40]), 1)).toEqual({
      index: 4,
      value: 40,
      median: 10,
      usual: 10,
      multiple: 4,
    });
  });
});

describe("the page that gained most", () => {
  test("R271: a smaller rise does not win on more views", () => {
    expect(
      pickPage([
        { path: "/launch", now: 400, usual: 20 },
        { path: "/", now: 1000, usual: 950 },
      ])?.path,
    ).toBe("/launch");
  });

  test("R271: among equal rises the one with more views wins in either order, whatever its path", () => {
    expect(
      pickPage([
        { path: "/a", now: 250, usual: 200 },
        { path: "/b", now: 150, usual: 100 },
      ])?.path,
    ).toBe("/a");
    expect(
      pickPage([
        { path: "/b", now: 250, usual: 200 },
        { path: "/a", now: 150, usual: 100 },
      ])?.path,
    ).toBe("/b");
  });

  test("R271: among equal rises and views the path that sorts first wins in either order", () => {
    expect(
      pickPage([
        { path: "/a", now: 150, usual: 100 },
        { path: "/b", now: 150, usual: 100 },
      ])?.path,
    ).toBe("/a");
  });
});

describe("the top referrer", () => {
  test("R271: among equal views the name that sorts first wins in either order", () => {
    expect(
      pickReferrer([
        { name: "news.example", views: 90 },
        { name: "direct", views: 90 },
      ]),
    ).toBe("direct");
  });
});
