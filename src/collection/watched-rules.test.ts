import { describe, expect, test } from "bun:test";
import { dayKey, watchedKey } from "./store";
import {
  blocksOf,
  escapeLike,
  neededChunks,
  parsePattern,
  prefixLike,
  statusClass,
  sumByClass,
} from "./watched-rules";
import { type Chunk, DAY_MS } from "./window";

const day = (iso: string) => Date.parse(`${iso}T00:00:00Z`);

function chunks(from: string, count: number): Chunk[] {
  return Array.from({ length: count }, (_, i) => ({
    start: new Date(day(from) + i * DAY_MS),
    end: new Date(day(from) + (i + 1) * DAY_MS),
  }));
}

const isoDays = (list: readonly Chunk[]) => list.map((c) => c.start.toISOString().slice(0, 10));

describe("patterns", () => {
  test("R9: a path ending in a star is a prefix, any other path is exact", () => {
    expect(parsePattern("/feed.xml")).toEqual({ kind: "exact", value: "/feed.xml" });
    expect(parsePattern("/blog/*")).toEqual({ kind: "prefix", value: "/blog/" });
    expect(parsePattern("/*")).toEqual({ kind: "prefix", value: "/" });
  });

  test("R9: a star anywhere else is no pattern", () => {
    expect(parsePattern("/a*b")).toBeUndefined();
    expect(parsePattern("/a**")).toBeUndefined();
    expect(parsePattern("/*/a")).toBeUndefined();
  });

  test("R9: LIKE characters are escaped with a backslash and a prefix gets a percent sign", () => {
    expect(escapeLike("/a_b/50%\\c")).toBe("/a\\_b/50\\%\\\\c");
    expect(prefixLike("/downloads/")).toBe("/downloads/%");
    expect(prefixLike("/a_b/")).toBe("/a\\_b/%");
  });
});

describe("status classes", () => {
  test("R9: 200 to 599 fall in their class, anything else is not counted", () => {
    expect(statusClass(200)).toBe("s2xx");
    expect(statusClass(299)).toBe("s2xx");
    expect(statusClass(304)).toBe("s3xx");
    expect(statusClass(404)).toBe("s4xx");
    expect(statusClass(599)).toBe("s5xx");
    for (const status of [0, 101, 199, 600, 999, -1, 200.5]) {
      expect(statusClass(status)).toBeUndefined();
    }
  });

  test("R9: counts add up per class, odd statuses are left out, no group gives zeros", () => {
    const groups = [
      { status: 200, count: 10, sampleInterval: 1 },
      { status: 206, count: 2, sampleInterval: 1 },
      { status: 301, count: 3, sampleInterval: 1 },
      { status: 404, count: 4, sampleInterval: 1 },
      { status: 503, count: 5, sampleInterval: 1 },
      { status: 101, count: 99, sampleInterval: 1 },
    ];
    expect(sumByClass(groups)).toEqual({ s2xx: 12, s3xx: 3, s4xx: 4, s5xx: 5, sampled: false });
    expect(sumByClass([])).toEqual({ s2xx: 0, s3xx: 0, s4xx: 0, s5xx: 0, sampled: false });
  });

  test("R20: a group with a sampling interval above 1 marks the day as sampled", () => {
    const groups = [
      { status: 200, count: 1, sampleInterval: 1 },
      { status: 200, count: 1, sampleInterval: 2 },
    ];
    expect(sumByClass(groups).sampled).toBe(true);
  });
});

describe("days and blocks", () => {
  const KEY = watchedKey("example.com", "/feed.xml");

  test("R11: a path needs yesterday, today and every day without a whole-day marker", () => {
    const all = chunks("2024-01-10", 6);
    const replace = { start: new Date(day("2024-01-14")), end: new Date(day("2024-01-16")) };
    const existing = new Set(
      ["2024-01-10", "2024-01-11", "2024-01-13", "2024-01-14", "2024-01-15"].map((d) =>
        dayKey(KEY, d),
      ),
    );
    expect(isoDays(neededChunks({ chunks: all, replace, key: KEY, existing }))).toEqual([
      "2024-01-12",
      "2024-01-14",
      "2024-01-15",
    ]);
    // Another path's markers do not count.
    const other = new Set([dayKey(watchedKey("example.com", "/other"), "2024-01-10")]);
    expect(neededChunks({ chunks: all, replace, key: KEY, existing: other })).toHaveLength(6);
  });

  test("R9: days are grouped in blocks a day shorter than the given span", () => {
    const blocks = blocksOf(chunks("2024-01-01", 70), 31 * DAY_MS);
    expect(blocks.map((b) => b.length)).toEqual([30, 30, 10]);
    expect(blocksOf([], 30 * DAY_MS)).toEqual([]);
  });

  test("R9: a block never spans more than 31 days, whatever Cloudflare allows", () => {
    expect(blocksOf(chunks("2024-01-01", 40), 365 * DAY_MS).map((b) => b.length)).toEqual([31, 9]);
  });

  test("R9: a block spans gaps, and a lone day is a block of its own", () => {
    const all = chunks("2024-01-01", 60);
    const needed = [all[0], all[2], all[50]].filter((c): c is Chunk => c !== undefined);
    expect(blocksOf(needed, 30 * DAY_MS).map((b) => b.length)).toEqual([2, 1]);
  });
});
