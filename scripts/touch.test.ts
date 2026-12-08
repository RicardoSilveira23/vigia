import { describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { tailOf } from "./browser";
import {
  CARD_EXCEPTIONS,
  debuggingPort,
  dragPoints,
  followedFinger,
  isHoverCondition,
  mismatchText,
  resultLine,
  STYLE_ROLES,
  type StyleRecord,
  styleMismatches,
  unguardedHoverRules,
  unmeasuredRoles,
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

const seen = (
  role: string,
  property: string,
  value: string,
  item: string,
  page = "/",
  viewport = "desktop",
): StyleRecord => ({ viewport, page, item, role, property, value });

describe("the likeness check", () => {
  test("R256: records of the old drift fail: a title at +9 and at +17, cards 32 and 16 apart, a head 28 and 20 tall", () => {
    const found = styleMismatches([
      seen("card titles", "offset from card top", "9px", "section#sites"),
      seen("card titles", "offset from card top", "17px", "section#top-pages", "/site/example.com"),
      seen("cards", "gap to the next card", "32px", "section#sites"),
      seen("cards", "gap to the next card", "16px", "section#top-pages", "/site/example.com"),
      seen("card heads", "height", "28px", "section#sites"),
      seen("card heads", "height", "20px", "section#referrers", "/site/example.com"),
    ]);
    expect(found.map((m) => `${m.role}: ${m.property}`)).toEqual([
      "card titles: offset from card top",
      "cards: gap to the next card",
      "card heads: height",
    ]);
    expect(found[0]?.values).toEqual([
      { value: "9px", where: ["/ section#sites"] },
      { value: "17px", where: ["/site/example.com section#top-pages"] },
    ]);
    const text = mismatchText(found);
    expect(text).toContain(
      "desktop card titles offset from card top: 9px at / section#sites vs 17px at",
    );
    expect(text).toContain("cards gap to the next card: 32px");
  });

  test("R256: equal records pass, and a value may differ between the window sizes", () => {
    expect(
      styleMismatches([
        seen("cards", "padding-left", "20px", "section#sites"),
        seen("cards", "padding-left", "20px", "section#top-pages", "/site/example.com"),
        seen("cards", "padding-left", "16px", "section#sites", "/", "phone"),
        seen("cards", "padding-left", "16px", "section#top-pages", "/site/example.com", "phone"),
      ]),
    ).toEqual([]);
    expect(mismatchText([])).toBe("");
  });

  test("R256: a long list of differences is cut to the first few, with how many more", () => {
    const records = ["a", "b", "c", "d", "e"].flatMap((property) => [
      seen("rows", property, "1px", "li"),
      seen("rows", property, "2px", "li"),
    ]);
    const found = styleMismatches(records);
    expect(found).toHaveLength(5);
    expect(mismatchText(found, 2).endsWith("; and 3 more")).toBe(true);
  });

  test("R256: a role found fewer than twice on a window size has gone stale", () => {
    const one = (role: string, viewport: string) => seen(role, "p", "1px", "x", "/", viewport);
    const all = STYLE_ROLES.flatMap((role) => [one(role, "desktop"), one(role, "desktop")]);
    expect(unmeasuredRoles(all, ["desktop"])).toEqual([]);
    expect(unmeasuredRoles(all.slice(2), ["desktop"])).toEqual(["cards on desktop"]);
    expect(unmeasuredRoles(all, ["desktop", "phone"])).toHaveLength(STYLE_ROLES.length);
  });

  test("R256: every card left out of the likeness says why", () => {
    expect(CARD_EXCEPTIONS.length).toBeLessThanOrEqual(3);
    for (const exception of CARD_EXCEPTIONS) {
      expect(exception.selector).not.toBe("");
      expect(exception.why.length).toBeGreaterThan(20);
    }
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
