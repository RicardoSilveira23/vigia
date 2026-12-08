import { describe, expect, test } from "bun:test";
import { AXIS_STEPS, limitScale, scaleTop } from "./scale";

/** A small seeded generator, so a failure repeats. */
function seeded(seed: number): () => number {
  let state = seed;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 2 ** 32;
  };
}

/** Counts across the magnitudes a row or a chart meets, with gaps. */
function series(next: () => number): (number | null)[] {
  const scale = 10 ** Math.floor(next() * 8);
  return Array.from({ length: 1 + Math.floor(next() * 30) }, () =>
    next() < 0.15 ? null : Math.floor(next() * scale),
  );
}

describe("one chart scale", () => {
  test("R256: the top reaches the largest value, with and without whole steps", () => {
    const next = seeded(256);
    for (let i = 0; i < 500; i++) {
      const values = series(next);
      const largest = Math.max(0, ...values.map((v) => v ?? 0));
      expect(scaleTop(values, { whole: true })).toBeGreaterThanOrEqual(largest);
      expect(scaleTop(values)).toBeGreaterThanOrEqual(largest);
    }
  });

  test("R256: a larger series never gets a lower top", () => {
    const next = seeded(257);
    for (let i = 0; i < 500; i++) {
      const values = series(next);
      const bigger = [...values, Math.floor(next() * 10 ** Math.floor(next() * 8))];
      expect(scaleTop(bigger, { whole: true })).toBeGreaterThanOrEqual(
        scaleTop(values, { whole: true }),
      );
      // Without whole steps, nothing drawn reads 4 by rule, so only a series that draws something compares.
      if (values.some((v) => v !== null && v > 0)) {
        expect(scaleTop(bigger)).toBeGreaterThanOrEqual(scaleTop(values));
      }
      const single = Math.floor(next() * 100_000);
      expect(
        scaleTop([single + 1 + Math.floor(next() * 100)], { whole: true }),
      ).toBeGreaterThanOrEqual(scaleTop([single], { whole: true }));
    }
  });

  test("R256: a scale of counts has a floor, so a few small counts are not stretched", () => {
    const next = seeded(258);
    for (let i = 0; i < 200; i++) {
      const values = Array.from({ length: 1 + Math.floor(next() * 20) }, () =>
        next() < 0.2 ? null : Math.floor(next() * (AXIS_STEPS + 1)),
      );
      expect(scaleTop(values, { whole: true })).toBe(AXIS_STEPS);
    }
    expect(scaleTop([1, 1, 1], { whole: true })).toBe(AXIS_STEPS);
    expect(scaleTop([], { whole: true })).toBe(AXIS_STEPS);
    expect(scaleTop([null, 0], { whole: true })).toBe(AXIS_STEPS);
  });

  test("R256: the top is a round figure, and whole steps are whole numbers", () => {
    const next = seeded(259);
    for (let i = 0; i < 500; i++) {
      const values = series(next);
      const top = scaleTop(values, { whole: true });
      for (const k of [1, 2, 3, 4]) expect(Number.isInteger((top * k) / AXIS_STEPS)).toBe(true);
      const step = top / AXIS_STEPS;
      const digits = String(step).replace(".", "").replace(/0+$/, "");
      expect(["1", "15", "2", "25", "3", "4", "5", "6", "8"]).toContain(digits);
    }
  });

  test("R256: a gap, a negative value and a value that is not a figure draw nothing", () => {
    expect(scaleTop([null, undefined, -5, Number.NaN, Number.POSITIVE_INFINITY])).toBe(AXIS_STEPS);
    expect(scaleTop([null, 349, undefined])).toBe(400);
  });
});

describe("the scale of a check with limits", () => {
  const HEIGHT = 70;
  const GAP = 16;

  test("R281: one top fits the line, the Good limit and the Bad limit", () => {
    for (const [values, good, bad] of [
      [[1.2, 4.8, null], 2.5, 4],
      [[100, 420, 90], 200, 500],
      [[0.02, 0.17], 0.1, 0.25],
      [[], 2.5, 4],
    ] as const) {
      const s = limitScale(values, good, bad, HEIGHT, GAP);
      expect(s.top).toBeGreaterThanOrEqual(bad);
      expect(s.top).toBeGreaterThanOrEqual(Math.max(0, ...values.map((v) => v ?? 0)));
      expect(s.badY).toBeLessThan(s.goodY);
      expect(s.goodY).toBeLessThan(HEIGHT);
      expect(s.badY).toBeGreaterThanOrEqual(0);
    }
  });

  test("R281: the labels sit on their limits when there is room", () => {
    const s = limitScale([1, 2], 2.5, 4, HEIGHT, GAP);
    expect(s.goodLabelY).toBe(s.goodY);
    expect(s.badLabelY).toBe(s.badY);
  });

  test("R281: the labels stay a label apart and inside the plot, whatever the limits and the line", () => {
    const next = seeded(281);
    for (let i = 0; i < 300; i++) {
      const good = 0.01 + next() * 10;
      const bad = good * (1.01 + next() * 3);
      const peak = next() * bad * 3;
      const s = limitScale([peak], good, bad, HEIGHT, GAP);
      expect(s.goodLabelY - s.badLabelY).toBeGreaterThanOrEqual(GAP - 1e-9);
      expect(s.badLabelY).toBeGreaterThanOrEqual(GAP / 2 - 1e-9);
      expect(s.goodLabelY).toBeLessThanOrEqual(HEIGHT - GAP / 2 + 1e-9);
      expect(s.top).toBeGreaterThanOrEqual(Math.max(bad, peak));
    }
  });
});
