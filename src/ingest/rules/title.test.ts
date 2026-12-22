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

  test("R16a: a cut title does not keep the text it was cut from in memory", () => {
    const tail = "y".repeat(20_000);
    const kept: (string | null)[] = [];
    Bun.gc(true);
    const before = process.memoryUsage().rss;
    for (let i = 0; i < 5_000; i += 1) kept.push(cleanTitle(`${i} ${tail}${i}`.split("").join("")));
    Bun.gc(true);
    // The whole texts are 100 MB, the titles 1 MB.
    expect(process.memoryUsage().rss - before).toBeLessThan(60_000_000);
    expect(kept).toHaveLength(5_000);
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

describe("R16a: title cleaning at the edges", () => {
  test("R16a: a run of control characters becomes one space", () => {
    expect(cleanTitle("A\u0000\u0001\u2028\u2029B")).toBe("A B");
  });

  test.each([
    ["U+10000 (lowest pair)", "\u{10000}"],
    ["U+10FC00 (highest lead)", "\u{10FC00}"],
  ])("R16a: a cut never splits a surrogate pair: %s", (_what, char) => {
    expect(cleanTitle(`${"x".repeat(MAX_TITLE - 1)}${char}yy`)).toBe("x".repeat(MAX_TITLE - 1));
  });

  test("R16a: a character above the surrogates is kept whole at the cut", () => {
    expect(cleanTitle(`${"x".repeat(MAX_TITLE - 1)}\uff41yy`)).toBe(
      `${"x".repeat(MAX_TITLE - 1)}\uff41`,
    );
  });

  test("R16a: a title that needs no cut keeps its last unit, even a lone lead", () => {
    const exact = `${"x".repeat(MAX_TITLE - 1)}\ud83d`;
    expect(cleanTitle(exact)).toBe(exact);
    expect(cleanTitle("a\ud83d")).toBe("a\ud83d");
  });

  test("R16a: a cut that ends on a space leaves no space at the end", () => {
    expect(cleanTitle(`${"x".repeat(MAX_TITLE - 1)} yy`)).toBe("x".repeat(MAX_TITLE - 1));
  });
});

describe("R16a: title tracker limits", () => {
  test("R16a: the stored title seen again never counts towards replacing itself", () => {
    const tracker = new TitleTracker();
    expect(tracker.record("s/a", "One")).toBe("One");
    for (let i = 0; i < 30; i += 1) expect(tracker.record("s/a", "One")).toBeNull();
  });

  test("R16a: a replacement forgets the counts of the other candidates", () => {
    const tracker = new TitleTracker();
    tracker.record("s/a", "One");
    for (let i = 0; i < 5; i += 1) tracker.record("s/a", "Two");
    for (let i = 0; i < 11; i += 1) tracker.record("s/a", "Three");
    for (let i = 1; i <= 10; i += 1) expect(tracker.record("s/a", "Two")).toBeNull();
    expect(tracker.record("s/a", "Two")).toBe("Two");
  });

  test("R16a: past 20 candidates for a page, a new title is not counted", () => {
    const tracker = new TitleTracker();
    tracker.record("s/a", "One");
    for (let c = 1; c <= 20; c += 1) tracker.record("s/a", `Candidate ${c}`);
    for (let i = 0; i < 30; i += 1) expect(tracker.record("s/a", "Late")).toBeNull();
    // A candidate counted before the limit still counts on.
    for (let i = 2; i <= 10; i += 1) expect(tracker.record("s/a", "Candidate 1")).toBeNull();
    expect(tracker.record("s/a", "Candidate 1")).toBe("Candidate 1");
  });

  test("R16a: past 5,000 pages the oldest page is forgotten, the others are kept", () => {
    const tracker = new TitleTracker();
    for (let p = 0; p < 5000; p += 1) expect(tracker.record(`s/${p}`, `T${p}`)).toBe(`T${p}`);
    expect(tracker.record("s/1", "T1")).toBeNull();
    expect(tracker.record("s/new", "New")).toBe("New");
    expect(tracker.record("s/1", "T1")).toBeNull();
    expect(tracker.record("s/0", "T0")).toBe("T0");
  });
});
