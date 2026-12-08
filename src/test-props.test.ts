import { describe, expect, test } from "bun:test";
import { forAll, rng } from "./test-props";

describe("test-props", () => {
  test("R27: the same seed gives the same numbers, in range", () => {
    const [a, b] = [rng(7), rng(7)];
    for (let i = 0; i < 100; i++) {
      const n = a.int(3, 9);
      expect(n).toBe(b.int(3, 9));
      expect(n).toBeGreaterThanOrEqual(3);
      expect(n).toBeLessThanOrEqual(9);
    }
  });

  test("R27: a failing case reports its seed and input", () => {
    expect(() =>
      forAll(
        100,
        50,
        (r) => r.int(0, 1000),
        (n) => expect(n).toBeLessThan(0),
      ),
    ).toThrow(/seed 100, input \d+/);
  });
});
