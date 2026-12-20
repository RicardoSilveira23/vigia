import { describe, expect, test } from "bun:test";
import { cleanTitle, MAX_TITLE, TitleTracker } from "./title";

describe("R16a: title cleaning", () => {
  test.each([
    ["  Hello  ", "Hello"],
    ["A\u0000B\tC\nD", "A B C D"],
    ["\u0007\u0008", null],
    ["", null],
    ["   ", null],
    [undefined, null],
    [null, null],
  ])("R16a: %p becomes %p", (raw, expected) => {
    expect(cleanTitle(raw)).toBe(expected);
  });

  test("R16a: cut to 200 characters, never in the middle of a pair", () => {
    expect(cleanTitle("x".repeat(300))).toHaveLength(MAX_TITLE);
    const cutAtPair = cleanTitle(`${"x".repeat(199)}\u{1F600}`);
    expect(cutAtPair).toBe("x".repeat(199));
  });

  test("R16a: cleaning twice gives the same result", () => {
    const once = cleanTitle(`  ${"é".repeat(150)}\n${"z".repeat(100)} `);
    expect(cleanTitle(once)).toBe(once);
  });
});

describe("R16a: title tracker", () => {
  test("R16a: the first title is written at once, the same title again is not", () => {
    const tracker = new TitleTracker();
    expect(tracker.record("s/a", "One")).toBe("One");
    expect(tracker.record("s/a", "One")).toBeNull();
  });

  test("R16a: a different title replaces only after more than 10 hits carried it", () => {
    const tracker = new TitleTracker();
    tracker.record("s/a", "One");
    for (let i = 1; i <= 10; i += 1) expect(tracker.record("s/a", "Two")).toBeNull();
    expect(tracker.record("s/a", "Two")).toBe("Two");
    expect(tracker.record("s/a", "Two")).toBeNull();
  });

  test("R16a: the count restarts after a replacement and is per page", () => {
    const tracker = new TitleTracker();
    tracker.record("s/a", "One");
    for (let i = 0; i < 11; i += 1) tracker.record("s/a", "Two");
    for (let i = 1; i <= 10; i += 1) expect(tracker.record("s/a", "One")).toBeNull();
    expect(tracker.record("s/a", "One")).toBe("One");
    expect(tracker.record("s/b", "Other")).toBe("Other");
  });

  test("R16a: an empty title never replaces or counts", () => {
    const tracker = new TitleTracker();
    tracker.record("s/a", "One");
    for (let i = 0; i < 30; i += 1) expect(tracker.record("s/a", "  ")).toBeNull();
    expect(tracker.record("s/a", "Two")).toBeNull();
  });
});
