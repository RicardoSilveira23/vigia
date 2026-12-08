import { describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { tailOf } from "./browser";
import {
  debuggingPort,
  dragPoints,
  followedFinger,
  isHoverCondition,
  resultLine,
  unguardedHoverRules,
} from "./touch-checks";

describe("the touch check", () => {
  test("R241: a :hover rule outside a (hover: hover) media condition is reported, one inside is not", () => {
    expect(
      unguardedHoverRules([
        { selector: "a:hover", media: [] },
        { selector: ".tile:hover", media: ["(min-width: 600px)"] },
        { selector: "a.site-row:hover", media: ["(hover: hover)"] },
        { selector: "a.step:hover", media: ["(min-width: 600px)", "(hover: hover)"] },
        { selector: "a.site-row", media: [] },
      ]),
    ).toEqual(["a:hover", ".tile:hover"]);
  });

  test("R241: only the exact (hover: hover) condition guards a :hover rule", () => {
    for (const condition of [
      "(hover: hover)",
      "(hover:hover)",
      "( hover : hover )",
      "(Hover: Hover)",
    ]) {
      expect(isHoverCondition(condition)).toBe(true);
    }
    for (const condition of [
      "(any-hover: hover)",
      "not (hover: hover)",
      "(hover: none)",
      "(hover: hover) and (min-width: 600px)",
      "not all and (hover: hover)",
    ]) {
      expect(isHoverCondition(condition)).toBe(false);
    }
    expect(
      unguardedHoverRules([
        { selector: "a:hover", media: ["(any-hover: hover)"] },
        { selector: "b:hover", media: ["not (hover: hover)"] },
        { selector: "c:hover", media: ["(hover:hover)"] },
      ]),
    ).toEqual(["a:hover", "b:hover"]);
  });

  test("R241: a drag follows a finger when it shows three readings and ends on another than it began with", () => {
    expect(followedFinger(["a", "b", "c", "d"])).toBe(true);
    expect(followedFinger(["a", "b", "a", "b"])).toBe(false);
    expect(followedFinger(["a", "b", "c", "a"])).toBe(false);
    expect(followedFinger(["a", "a", "a"])).toBe(false);
    expect(followedFinger([])).toBe(false);
  });

  test("R241: a drag runs along the middle of the box from one fraction of its width to the other", () => {
    const points = dragPoints({ x: 10, y: 20, width: 100, height: 40 }, 0.1, 0.9, 4);
    expect(points).toHaveLength(5);
    expect(points[0]).toEqual({ x: 20, y: 40 });
    expect(points[4]).toEqual({ x: 100, y: 40 });
    expect(new Set(points.map((point) => point.y))).toEqual(new Set([40]));
  });

  test("R241: the debugging port is the first line of the file, and nothing until it is written", () => {
    expect(debuggingPort("43211\n/devtools/browser/some-id")).toBe(43211);
    expect(debuggingPort("")).toBeNull();
    expect(debuggingPort("0\n")).toBeNull();
    expect(debuggingPort("65536\n")).toBeNull();
    expect(debuggingPort("port\n")).toBeNull();
  });

  test("R241: a result line says PASS, or FAIL with what was seen", () => {
    expect(resultLine("R238", "no stuck hover", null)).toBe("PASS R238: no stuck hover");
    expect(resultLine("R238", "no stuck hover", "3 rules")).toBe(
      "FAIL R238: no stuck hover (3 rules)",
    );
  });
});

describe("a failed browser start", () => {
  test("R241: the error carries the last lines the browser wrote, or nothing when it wrote none", () => {
    const dir = mkdtempSync(join(tmpdir(), "vigia-tail-"));
    try {
      const log = join(dir, "stderr.log");
      expect(tailOf(log)).toBe("");
      writeFileSync(log, "");
      expect(tailOf(log)).toBe("");
      writeFileSync(
        log,
        `${Array.from({ length: 20 }, (_, i) => `line ${i + 1}`).join("\r\n")}\r\n`,
      );
      expect(tailOf(log, 2)).toBe("; its last output:\nline 19\nline 20");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
