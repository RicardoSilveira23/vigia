import { describe, expect, test } from "bun:test";
import {
  countDifferences,
  MAX_DIFFERING,
  parseArguments,
  referenceName,
  resultLine,
  verdict,
} from "./visual-checks";

const same = { width: 100, height: 100 };

describe("the visual check", () => {
  test("R251: a reference is named view, size and theme", () => {
    expect(referenceName("overview", "desktop", "light")).toBe("overview-desktop-light.png");
    expect(referenceName("page", "phone", "dark")).toBe("page-phone-dark.png");
  });

  test("R252: a channel moving by no more than the tolerance is not a difference", () => {
    const a = new Uint8ClampedArray([10, 10, 10, 255, 0, 0, 0, 255]);
    const b = new Uint8ClampedArray([26, 0, 10, 255, 0, 0, 40, 255]);
    expect(countDifferences(a, b, 16)).toBe(1);
    expect(countDifferences(a, a, 0)).toBe(0);
  });

  test("R253: a view passes at the limit and fails above it, whatever the size of the image", () => {
    const at = { reference: same, render: same, differing: 8 };
    expect(verdict(at).ok).toBe(true);
    expect(verdict({ ...at, differing: 9 }).ok).toBe(false);
    expect(verdict({ ...at, differing: 0 }).share).toBe(0);
    const tall = { width: 1280, height: 5000 };
    expect(verdict({ reference: tall, render: tall, differing: 9 }).ok).toBe(false);
    expect(MAX_DIFFERING).toBe(8);
  });

  test("R253: a change of size fails whatever the pixels say", () => {
    const result = verdict({ reference: same, render: { width: 100, height: 120 }, differing: 0 });
    expect(result.ok).toBe(false);
    expect(result.sizeChanged).toBe(true);
  });

  test("R254: a line says PASS or FAIL with the share, the size change or the missing reference", () => {
    expect(resultLine("a.png", { reference: same, render: same, differing: 0 })).toBe(
      "PASS a.png: 0.000 % differ",
    );
    expect(
      resultLine("a.png", { reference: same, render: same, differing: 50 }, MAX_DIFFERING, "d.png"),
    ).toBe("FAIL a.png: 0.500 % differ (50 px, limit 8 px), diff d.png");
    expect(
      resultLine("a.png", { reference: same, render: { width: 100, height: 90 }, differing: 0 }),
    ).toBe("FAIL a.png: size 100x90, reference 100x100");
    expect(resultLine("a.png", null)).toContain("FAIL a.png: no reference");
  });

  test("R255: only --update is an argument", () => {
    expect(parseArguments([])).toEqual({ update: false });
    expect(parseArguments(["--update"])).toEqual({ update: true });
    expect(parseArguments(["--updat"])).toBeNull();
    expect(parseArguments(["--update", "x"])).toBeNull();
  });
});
