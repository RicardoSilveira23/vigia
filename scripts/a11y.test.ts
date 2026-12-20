import { expect, test } from "bun:test";
import {
  blend,
  contrastFailures,
  contrastRatio,
  neededContrast,
  parseColour,
  summary,
  type TextSample,
  targetFailures,
  textContrast,
} from "./a11y";

const sample = (over: Partial<TextSample>): TextSample => ({
  item: "p",
  text: "Visits",
  color: "rgb(0, 0, 0)",
  layers: ["rgb(255, 255, 255)"],
  opacity: 1,
  size: 14,
  weight: 400,
  ...over,
});

test("Accessibility: computed colours are read in the forms the browser gives", () => {
  expect(parseColour("rgb(1, 2, 3)")).toEqual([1, 2, 3, 1]);
  expect(parseColour("rgba(1, 2, 3, 0.5)")).toEqual([1, 2, 3, 0.5]);
  expect(parseColour("color(srgb 1 0 0 / 50%)")).toEqual([255, 0, 0, 0.5]);
  expect(parseColour("transparent")).toEqual([0, 0, 0, 0]);
  expect(parseColour("oklch(0.5 0.1 20)")).toBeNull();
});

test("Accessibility: contrast runs from 1 to 21 and the need follows the text size", () => {
  expect(contrastRatio([0, 0, 0, 1], [255, 255, 255, 1])).toBeCloseTo(21, 5);
  expect(contrastRatio([9, 9, 9, 1], [9, 9, 9, 1])).toBe(1);
  expect(neededContrast(14, 400)).toBe(4.5);
  expect(neededContrast(24, 400)).toBe(3);
  expect(neededContrast(19, 700)).toBe(3);
  expect(neededContrast(19, 600)).toBe(4.5);
});

test("Accessibility: half-transparent layers are blended down to the page", () => {
  expect(blend([0, 0, 0, 0.5], [255, 255, 255, 1])).toEqual([127.5, 127.5, 127.5, 1]);
  // A see-through layer over nothing opaque sits on the white canvas.
  expect(textContrast(sample({ layers: ["rgba(0, 0, 0, 0)"] }))).toBeCloseTo(21, 5);
});

test("Accessibility: the opacity of an ancestor fades the text and can fail it", () => {
  const grey = sample({ color: "rgb(100, 100, 100)" });
  expect(contrastFailures([grey])).toEqual([]);
  const faded = { ...grey, opacity: 0.5 };
  expect(textContrast(faded)).toBeLessThan(4.5);
  expect(contrastFailures([faded])[0]).toMatch(/^p "Visits" 2\.\d\d:1, needs 4\.5:1$/);
});

test("Accessibility: a colour that cannot be read fails rather than passes", () => {
  expect(contrastFailures([sample({ color: "oklch(0.5 0.1 20)" })])).toEqual([
    'p "Visits" has a colour that cannot be read',
  ]);
});

test("Accessibility: a target under 44 px either way fails", () => {
  expect(
    targetFailures([
      { item: "a 'Home'", width: 44, height: 44 },
      { item: "a 'Pages'", width: 120, height: 40 },
      { item: "button 'x'", width: 43.2, height: 48 },
    ]),
  ).toEqual(["a 'Pages' 120x40", "button 'x' 43x48"]);
});

test("Accessibility: a long list of findings is cut to a few and a count", () => {
  expect(summary(["a", "b", "c"], 2)).toBe("a; b; and 1 more");
  expect(summary(["a"], 2)).toBe("a");
});
