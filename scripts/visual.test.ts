import { expect, test } from "bun:test";
import { join } from "node:path";
import {
  countDifferences,
  MAX_DIFFERING,
  parseArguments,
  passes,
  referenceDir,
  referenceName,
  resultLine,
} from "./visual-checks";

const pixels = (...values: number[]) => new Uint8ClampedArray(values);
const size = { width: 10, height: 10 };

test("Visual: a reference is named by view, width and theme, under its platform", () => {
  expect(referenceName("home", 390, "dark")).toBe("home-390-dark.png");
  expect(referenceDir("root", "linux")).toBe(join("root", "tests", "visual", "linux"));
});

test("Visual: a pixel differs only when a channel moves past the tolerance", () => {
  const a = pixels(10, 10, 10, 255, 10, 10, 10, 255);
  expect(countDifferences(a, pixels(26, 10, 10, 255, 10, 10, 10, 255), 16)).toBe(0);
  expect(countDifferences(a, pixels(27, 10, 10, 255, 10, 10, 10, 255), 16)).toBe(1);
  expect(countDifferences(a, pixels(10, 10, 10, 0, 10, 10, 10, 0), 16)).toBe(2);
});

test("Visual: at most 8 differing pixels pass, and a changed size fails", () => {
  expect(MAX_DIFFERING).toBe(8);
  expect(passes({ reference: size, render: size, differing: 8 })).toBe(true);
  expect(passes({ reference: size, render: size, differing: 9 })).toBe(false);
  expect(passes({ reference: size, render: { width: 10, height: 11 }, differing: 0 })).toBe(false);
});

test("Visual: one PASS or FAIL line per view", () => {
  expect(resultLine("home-390-light.png", { reference: size, render: size, differing: 0 })).toBe(
    "PASS home-390-light.png: 0 px differ",
  );
  expect(resultLine("home-390-light.png", { reference: size, render: size, differing: 9 })).toBe(
    "FAIL home-390-light.png: 9 px differ (limit 8 px)",
  );
  expect(resultLine("x.png", null)).toStartWith("FAIL x.png: no reference");
  expect(
    resultLine("x.png", { reference: size, render: { width: 10, height: 12 }, differing: 0 }),
  ).toBe("FAIL x.png: size 10x12, reference 10x10");
});

test("Visual: only --update is taken", () => {
  expect(parseArguments([])).toEqual({ update: false });
  expect(parseArguments(["--update"])).toEqual({ update: true });
  expect(parseArguments(["--gate"])).toBeNull();
});
