import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { lintSource, lintTree, TOKEN_FILE } from "./lint-tokens";

const ROOT = join(import.meta.dir, "..");
const kinds = (path: string, text: string) => lintSource(path, text).map((f) => f.kind);

describe("lint-tokens", () => {
  test("R63: a hex colour outside the token file is rejected", () => {
    expect(kinds("src/reporting/ui/card.css", "a { color: #fff; }")).toEqual(["colour"]);
  });

  test("R63: a px or rem value outside the token file is rejected", () => {
    expect(kinds("src/reporting/ui/card.css", "a { padding: 12px; }")).toEqual(["length"]);
    expect(kinds("src/reporting/page.ts", 'const s = "margin: 1.5rem";')).toEqual(["length"]);
  });

  test("R63: a numeric font weight is rejected", () => {
    expect(kinds("src/reporting/ui/card.css", "a { font-weight: 600; }")).toEqual(["weight"]);
  });

  test("R63: the token file is accepted", () => {
    const tokens = readFileSync(join(ROOT, TOKEN_FILE), "utf8");
    expect(lintSource(TOKEN_FILE, tokens)).toEqual([]);
    expect(lintSource(TOKEN_FILE, "a { color: #fff; padding: 12px; }")).toEqual([]);
  });

  test("R63: tokens, keywords and unitless values pass", () => {
    const css = "a { color: var(--ink); padding: var(--space-3); line-height: 1.5; margin: 0; }";
    expect(lintSource("src/reporting/ui/card.css", css)).toEqual([]);
  });

  test("R63: a media query may name a width, a comment may not hide a value on the next line", () => {
    expect(lintSource("src/reporting/ui/a.css", "@media (min-width: 880px) {")).toEqual([]);
    const found = lintSource("src/reporting/ui/a.css", "/* 12px */\na { top: 3px; }");
    expect(found.map((f) => f.line)).toEqual([2]);
  });

  test("R63: files outside src/reporting are not checked", () => {
    expect(lintSource("docs/a.css", "a { color: #fff; }")).toEqual([]);
  });

  test("R63: the repository has no raw value outside the token file", () => {
    expect(lintTree(ROOT)).toEqual([]);
  });
});

describe("bundled font", () => {
  test("R572: Hanken Grotesk is one file with its licence beside it, and no other font ships", () => {
    const dir = join(ROOT, "src/reporting/assets/fonts");
    expect(readdirSync(dir).sort()).toEqual([
      "LICENSE-hanken-grotesk.txt",
      "hanken-grotesk-latin.woff2",
    ]);
    expect(readFileSync(join(dir, "hanken-grotesk-latin.woff2")).subarray(0, 4).toString()).toBe(
      "wOF2",
    );
    const licence = readFileSync(join(dir, "LICENSE-hanken-grotesk.txt"), "utf8");
    expect(licence).toContain("The Hanken Grotesk Project Authors");
    expect(licence).toContain("SIL OPEN FONT LICENSE Version 1.1");
  });
});
