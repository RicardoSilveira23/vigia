import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Manifest } from "../demo/manifest";
import { runSnapshot } from "../demo/snapshot";

/** Path classes that draw a line for a figure: the Line type, the comparison, Health's vital lines. */
const LINE_TYPE = new Set(["now", "now partial", "ln", "ln partial"]);
const COMPARISON = new Set(["then", "then dot"]);
const VITAL = /^(hl-line z-(good|warn|bad)|hl-good|hl-limit)$/;
/** Classes of paths that are not a stroke for a figure: areas, the control icon's fill, frame, share bars, legend keys, the mark's line. */
const OTHER =
  /^(ar|area|soft|band-edge|guides|baseline|hl-bar-(good|warn|bad)|sw-now|sw-then|mark-line)$/;

let dir = "";
let pages: { name: string; type: "bars" | "line"; markup: string }[] = [];

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "vigia-strokes-test-"));
  await runSnapshot(dir);
  const manifest = JSON.parse(readFileSync(join(dir, "manifest.json"), "utf8")) as Manifest;
  for (const [key, entry] of Object.entries(manifest.entries)) {
    if (!(entry.headers["Content-Type"] ?? "").startsWith("text/html")) continue;
    const read = (file: string) => readFileSync(join(dir, file), "utf8");
    pages.push({ name: key, type: "bars", markup: read(entry.files.none) });
    if (entry.files.line !== undefined)
      pages.push({ name: key, type: "line", markup: read(entry.files.line) });
  }
}, 120_000);
afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
  pages = [];
});

/** The classes of the paths that carry one, and a class-less path of the comparison svg is `then`. */
function pathClasses(markup: string): string[] {
  const classes = [...markup.matchAll(/<path\b[^>]*?\bclass="([^"]*)"/g)].map((m) => m[1] ?? "");
  for (const before of markup.matchAll(/<svg class="pv-before"[\s\S]*?<\/svg>/g))
    for (const tag of before[0].matchAll(/<path\b([^>]*)>/g))
      if (!/\bclass=/.test(tag[1] ?? "")) classes.push("then");
  return classes;
}

describe("the strokes of every seeded view", () => {
  test("R298: no view draws a line for a figure outside the Line type, Health's vital lines and the comparison", () => {
    expect(pages.length).toBeGreaterThan(20);
    for (const page of pages) {
      for (const cls of pathClasses(page.markup)) {
        const allowed =
          LINE_TYPE.has(cls) || COMPARISON.has(cls) || VITAL.test(cls) || OTHER.test(cls);
        if (!allowed) throw new Error(`${page.name} (${page.type}) draws a path of class "${cls}"`);
      }
    }
  });

  test("R298: with bars no view draws the Line type, and with line a count chart does", () => {
    const lines = pages.filter((p) => p.type === "line");
    expect(lines.length).toBeGreaterThan(0);
    for (const page of pages.filter((p) => p.type === "bars"))
      for (const cls of pathClasses(page.markup)) expect(LINE_TYPE.has(cls)).toBe(false);
    expect(lines.some((p) => pathClasses(p.markup).some((cls) => LINE_TYPE.has(cls)))).toBe(true);
  });
});
