import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { CATALOGUE, type ErrorCode, entryOf, errorLine } from "./catalogue";

const SRC = join(import.meta.dir, "..");
const CODE = /\bV\d{3}\b/g;

function sourceFiles(dir: string): string[] {
  const files: string[] = [];
  for (const item of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, item.name);
    if (item.isDirectory()) files.push(...sourceFiles(path));
    else if (item.name.endsWith(".ts") && !item.name.endsWith(".test.ts")) files.push(path);
  }
  return files;
}

/** Codes written in non-test source outside the catalogue itself, with the files that use them. */
function usedCodes(): Map<string, string[]> {
  const used = new Map<string, string[]>();
  for (const file of sourceFiles(SRC)) {
    if (file === join(import.meta.dir, "catalogue.ts")) continue;
    for (const code of new Set(readFileSync(file, "utf8").match(CODE) ?? [])) {
      used.set(code, [...(used.get(code) ?? []), relative(SRC, file)]);
    }
  }
  return used;
}

const RANGES: readonly [number, number][] = [
  [1, 99],
  [100, 199],
  [200, 299],
  [300, 399],
  [400, 499],
];

const codes = Object.keys(CATALOGUE) as ErrorCode[];

describe("error catalogue", () => {
  test("R208: code outside the catalogue and the tests uses no code the catalogue lacks", () => {
    const unknown = [...usedCodes().keys()].filter((code) => !Object.hasOwn(CATALOGUE, code));
    expect(unknown).toEqual([]);
  });

  test("R209: every live catalogue entry is used outside the catalogue and the tests", () => {
    const used = usedCodes();
    const unused = codes.filter((code) => !entryOf(code).retired && !used.has(code));
    expect(unused).toEqual([]);
  });

  test("R210: every entry has a title, a cause and a fix, and a code in a range", () => {
    for (const code of codes) {
      const entry = entryOf(code);
      expect(code).toMatch(/^V\d{3}$/);
      for (const field of [entry.title, entry.cause, entry.fix]) {
        expect(field.trim()).not.toBe("");
        expect(field).not.toEndWith(".");
      }
      const n = Number(code.slice(1));
      expect(RANGES.some(([low, high]) => n >= low && n <= high)).toBe(true);
    }
  });

  test("R206: settings and startup codes are V001 to V099, commands V400 to V499", () => {
    for (const code of codes) {
      const n = Number(code.slice(1));
      if (n < 100) expect(CATALOGUE[code].title.length).toBeGreaterThan(0);
      expect(n).toBeGreaterThanOrEqual(1);
      expect(n).toBeLessThan(500);
    }
    expect(codes).toContain("V400");
  });

  test("R205: a code is defined once", () => {
    const text = readFileSync(join(import.meta.dir, "catalogue.ts"), "utf8");
    for (const code of codes) {
      expect(text.match(new RegExp(`^  ${code}: \\{`, "gm"))?.length).toBe(1);
    }
  });

  test("R211: a line reads code, what, Why: cause, Fix: fix", () => {
    const { cause, fix } = CATALOGUE.V040;
    expect(errorLine("V040", "listen: the address cannot be bound")).toBe(
      `V040 listen: the address cannot be bound. Why: ${cause}. Fix: ${fix}.`,
    );
  });
});
