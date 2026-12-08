import { describe, expect, test } from "bun:test";
import { shareOfDay, sharePercent, shareScale, worstDay } from "./share";

const WARN = { name: "Warning", value: 2 } as const;
const BAD = { name: "Bad", value: 5 } as const;

describe("the scale of a share chart", () => {
  test("R283: the top is the next round step above the worst day or 1.05 times the Warning limit, whichever is larger", () => {
    // Worst day 1.51 and Warning 2: 2.1 is the larger, the next round top is 2.4.
    expect(shareScale([1.51, 0.5], [WARN, BAD]).top).toBe(2.4);
    // Worst day 1.04 and Warning 0.4: the worst day sets it.
    expect(shareScale([1.04], [{ name: "Warning", value: 0.4 }]).top).toBe(1.2);
    // A worst day far below the Warning limit still leaves room for the limit.
    expect(shareScale([0.08], [{ name: "Warning", value: 0.4 }]).top).toBe(0.6);
  });

  test("R283: a limit within the scale is drawn and one above it is not", () => {
    const [warn, bad] = [
      { name: "Warning", value: 0.4 },
      { name: "Bad", value: 1 },
    ] as const;
    expect(shareScale([1.04], [warn, bad]).limits).toEqual([warn, bad]);
    expect(shareScale([0.08], [warn, bad]).limits).toEqual([warn]);
    expect(shareScale([1.51], [WARN, BAD]).limits).toEqual([WARN]);
    // A worst day above the Bad limit brings it into the scale.
    expect(shareScale([6], [WARN, BAD]).limits).toEqual([WARN, BAD]);
  });

  test("R283: days without requests draw nothing and leave the Warning limit to set the scale", () => {
    expect(shareScale([null, null], [WARN, BAD])).toEqual({ top: 2.4, limits: [WARN] });
    expect(shareScale([], [])).toEqual({ top: 4, limits: [] });
  });

  test("R283: a day without requests has no share and a share is written to two decimals", () => {
    expect(shareOfDay({ requests: 0, count: 0 })).toBeNull();
    expect(shareOfDay({ requests: 200, count: 3 })).toBe(1.5);
    expect(shareOfDay({ requests: 10, count: 30 })).toBe(100);
    expect(sharePercent(1.5072)).toBe("1.51");
    expect(sharePercent(0.0804)).toBe("0.08");
    expect(sharePercent(2)).toBe("2");
  });
});

describe("the worst day of a share chart", () => {
  const day = (key: string, requests: number, count: number) => ({
    key,
    label: key,
    requests,
    count,
  });

  test("R283: the worst day is the one with the largest share, not the most errors", () => {
    const found = worstDay([day("a", 1000, 20), day("b", 100, 5), day("c", 0, 0)]);
    expect(found?.day.key).toBe("b");
    expect(found?.share).toBe(5);
  });

  test("R283: the earliest day wins a tie and no day with requests gives none", () => {
    expect(worstDay([day("a", 100, 2), day("b", 200, 4)])?.day.key).toBe("a");
    expect(worstDay([day("a", 0, 0)])).toBeNull();
    expect(worstDay([])).toBeNull();
  });
});
