import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Manifest } from "../demo/manifest";
import { runSnapshot } from "../demo/snapshot";

let dir = "";
let pages: { name: string; markup: string }[] = [];

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "vigia-hidden-focus-test-"));
  await runSnapshot(dir);
  const manifest = JSON.parse(readFileSync(join(dir, "manifest.json"), "utf8")) as Manifest;
  for (const [key, entry] of Object.entries(manifest.entries)) {
    if (!(entry.headers["Content-Type"] ?? "").startsWith("text/html")) continue;
    pages.push({ name: key, markup: readFileSync(join(dir, entry.files.none), "utf8") });
  }
}, 120_000);
afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
  pages = [];
});

/** What a visually hidden element holds: from its opening tag to the close that balances it. */
function hiddenBlocks(markup: string): { tag: string; inner: string }[] {
  const blocks: { tag: string; inner: string }[] = [];
  for (const open of markup.matchAll(/<([a-z]+)\b[^>]*\bclass="visually-hidden"[^>]*>/g)) {
    const tag = open[1] ?? "";
    const start = (open.index ?? 0) + open[0].length;
    const tags = new RegExp(`<(/?)${tag}\\b[^>]*>`, "g");
    tags.lastIndex = start;
    let depth = 1;
    for (let m = tags.exec(markup); m !== null; m = tags.exec(markup)) {
      depth += m[1] === "/" ? -1 : 1;
      if (depth === 0) {
        blocks.push({ tag, inner: markup.slice(start, m.index) });
        break;
      }
    }
  }
  return blocks;
}

const FOCUSABLE =
  /<(a\s[^>]*href=|button\b|summary\b|select\b|textarea\b|input\b(?![^>]*type="hidden")|[a-z]+\b[^>]*tabindex="(?!-1")[^"]*")/;

describe("visually hidden content on every seeded view", () => {
  test("R237: nothing inside a visually hidden block takes the keyboard focus, so Tab never lands where no ring shows", () => {
    expect(pages.length).toBeGreaterThan(20);
    let blocks = 0;
    for (const page of pages) {
      for (const block of hiddenBlocks(page.markup)) {
        blocks++;
        const hit = FOCUSABLE.exec(block.inner);
        if (hit !== null)
          throw new Error(`${page.name}: a hidden <${block.tag}> holds focusable ${hit[0]}`);
      }
    }
    expect(blocks).toBeGreaterThan(0);
  });

  test("R237: the block finder balances nested tags and reports a focusable child", () => {
    const markup =
      '<div class="visually-hidden"><div><table></table></div><summary>x</summary></div><a href="/">y</a>';
    const found = hiddenBlocks(markup);
    expect(found.length).toBe(1);
    expect(found[0]?.inner).toBe("<div><table></table></div><summary>x</summary>");
    expect(FOCUSABLE.test(found[0]?.inner ?? "")).toBe(true);
    expect(FOCUSABLE.test('<input type="hidden" name="tab">')).toBe(false);
  });
});
