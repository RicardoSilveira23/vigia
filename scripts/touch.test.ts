import { describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DARK, LIGHT } from "../src/reporting/tokens";
import { pageSocket, tailOf } from "./browser";
import {
  type AnimationRecord,
  animationFailures,
  type Box,
  bandFailures,
  blend,
  CARD_EXCEPTIONS,
  type ChartSample,
  chartFailures,
  chromeExpected,
  chromeFailures,
  clickFailures,
  contrastFailures,
  contrastRatio,
  datesFailures,
  debuggingPort,
  dragPoints,
  emptyCardFailures,
  type FilterNameSample,
  type FilterSample,
  failureText,
  figureValue,
  filterFailures,
  filterNameFailures,
  followedFinger,
  hoursGridFailures,
  hoursViewFailures,
  incompleteNoteFailures,
  isHoverCondition,
  type LayoutRecord,
  layoutFailures,
  type MoreSample,
  markCentreFailures,
  markFailures,
  mismatchText,
  moreFailures,
  neededContrast,
  overviewFooterFailures,
  type PeakSeen,
  parseColour,
  peakMarkFailures,
  type ReadingSample,
  readingFailures,
  reducedFailures,
  resultLine,
  ringFault,
  STYLE_ROLES,
  type StyleCheck,
  type StyleRecord,
  sameColour,
  styleFailures,
  styleMismatches,
  type TargetSample,
  type TextSample,
  targetFailures,
  targetNeed,
  textContrast,
  themeButtonFailures,
  todayFailures,
  transitionFailures,
  typeFailures,
  unguardedHoverRules,
  unmeasuredRoles,
  vacuousClaims,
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

  test("R243: a claim that checked no element on any view is reported, one that checked any is not", () => {
    const counts = [
      { claim: ".banner | display", checked: 0 },
      { claim: ".banner | display", checked: 2 },
      { claim: ".bar.partial | dashes", checked: 0 },
      { claim: ".bar.partial | dashes", checked: 0 },
      { claim: "html | scrollbar gutter", checked: 1 },
      // A floor is counted the same way: one that read no element is reported.
      { claim: ".mover-row | padding above", checked: 0 },
      { claim: ".overview-header | height", checked: 0 },
      { claim: ".overview-header | height", checked: 3 },
    ];
    expect(vacuousClaims(counts)).toEqual([".bar.partial | dashes", ".mover-row | padding above"]);
    expect(vacuousClaims(counts.slice(0, 2))).toEqual([]);
    expect(vacuousClaims([])).toEqual([]);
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
  test("R241: the page list is asked again until it answers late or names a page", async () => {
    let asked = 0;
    const socket = "ws://127.0.0.1/devtools/page/1";
    const page = [{ type: "page", webSocketDebuggerUrl: socket }];
    const server = Bun.serve({
      port: 0,
      async fetch() {
        asked += 1;
        // The first ask hangs past its step, the second answers without a page, the third names one.
        if (asked === 1) await new Promise((done) => setTimeout(done, 400));
        return Response.json(asked <= 2 ? [{ type: "other" }] : page);
      },
    });
    try {
      const origin = `http://127.0.0.1:${server.port}`;
      expect(await pageSocket(origin, { ms: 3_000, stepMs: 150 })).toBe(socket);
      expect(asked).toBe(3);
      asked = 1;
      await expect(pageSocket(origin, { ms: 300, stepMs: 100, gone: () => true })).rejects.toThrow(
        "did not list a page within 0 s (no page yet)",
      );
    } finally {
      server.stop(true);
    }
  });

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

const box = (left: number, right: number, top = 0, bottom = 44): Box => ({
  left,
  right,
  top,
  bottom,
});
const at = { where: "375 /", narrow: true };
const card = box(0, 300, 0, 400);

describe("what the page shows: colour, type and targets", () => {
  test("R241: failureText is null for none, else the first few with a count of the rest", () => {
    expect(failureText([])).toBeNull();
    expect(failureText(["a", "b"], 3)).toBe("a; b");
    expect(failureText(["a", "b", "c", "d", "e"], 3)).toBe("a; b; c; and 2 more");
  });

  test("R75: a computed colour is read as rgb, rgba, color(srgb) or transparent, and nothing else", () => {
    expect(parseColour("rgb(20, 25, 32)")).toEqual([20, 25, 32, 1]);
    expect(parseColour("rgba(0, 0, 0, 0.5)")).toEqual([0, 0, 0, 0.5]);
    expect(parseColour("rgb(0 0 0 / 50%)")).toEqual([0, 0, 0, 0.5]);
    expect(parseColour("color(srgb 1 0.5 0 / 0.2)")).toEqual([255, 127.5, 0, 0.2]);
    expect(parseColour("transparent")).toEqual([0, 0, 0, 0]);
    expect(parseColour("oklch(0.5 0.1 20)")).toBeNull();
    expect(sameColour("rgb(1, 2, 3)", "rgb(1, 2, 4)")).toBe(true);
    expect(sameColour("rgb(1, 2, 3)", "rgb(1, 2, 9)")).toBe(false);
    expect(sameColour("rgb(1, 2, 3)", "nonsense")).toBe(false);
  });

  test("R75: the bar read stands out from the other bars as much in light as in dark, and every bar keeps 3:1 on the card", () => {
    const rgba = (hex: string): [number, number, number, number] => [
      Number.parseInt(hex.slice(1, 3), 16),
      Number.parseInt(hex.slice(3, 5), 16),
      Number.parseInt(hex.slice(5, 7), 16),
      1,
    ];
    for (const theme of [LIGHT, DARK]) {
      expect(contrastRatio(rgba(theme.barread), rgba(theme.bar))).toBeGreaterThanOrEqual(2);
      expect(contrastRatio(rgba(theme.bar), rgba(theme.card))).toBeGreaterThanOrEqual(3);
      expect(contrastRatio(rgba(theme.barread), rgba(theme.card))).toBeGreaterThanOrEqual(3);
    }
  });

  test("R75: contrast is computed from known pairs, with the ground blended and the opacity counted", () => {
    expect(contrastRatio([0, 0, 0, 1], [255, 255, 255, 1])).toBeCloseTo(21, 5);
    expect(contrastRatio([0x76, 0x76, 0x76, 1], [255, 255, 255, 1])).toBeCloseTo(4.54, 2);
    expect(blend([0, 0, 0, 0.5], [255, 255, 255, 1])).toEqual([127.5, 127.5, 127.5, 1]);
    const text = (patch: Partial<TextSample> = {}): TextSample => ({
      where: "light 375 /",
      item: "p",
      text: "Visits",
      // The muted token on the card token, from the look doc.
      color: "rgb(91, 100, 115)",
      layers: ["rgb(255, 255, 255)"],
      opacity: 1,
      size: 14,
      weight: 400,
      ...patch,
    });
    expect(textContrast(text())).toBeGreaterThanOrEqual(4.5);
    // The same text with half its opacity, or on a ground that is almost its colour, fails.
    expect(textContrast(text({ opacity: 0.5 }))).toBeLessThan(4.5);
    expect(textContrast(text({ layers: ["rgb(140, 148, 161)"] }))).toBeLessThan(4.5);
    // A translucent layer is blended over the opaque one below it.
    expect(
      textContrast(
        text({ color: "rgb(20, 25, 32)", layers: ["rgba(0, 0, 0, 0.9)", "rgb(255, 255, 255)"] }),
      ),
    ).toBeLessThan(2);
    expect(textContrast(text({ color: "oklch(0 0 0)" }))).toBeNull();
    expect(contrastFailures([text()])).toEqual([]);
    expect(contrastFailures([text({ opacity: 0.5 })])[0]).toMatch(
      /^light 375 \/ p "Visits" is \d\.\d\d:1, needs 4\.5:1$/,
    );
    expect(contrastFailures([text({ color: "oklch(0 0 0)" })])[0]).toContain("cannot be read");
    // Large text needs 3:1: the previous-range grey on white is 3.0 and passes at 24 px only.
    const grey = text({ color: "rgb(140, 148, 161)", size: 24, weight: 600 });
    expect(contrastFailures([grey])).toEqual([]);
    expect(contrastFailures([{ ...grey, size: 20 }])).toHaveLength(1);
    expect(neededContrast(18.66, 700)).toBe(3);
    expect(neededContrast(18.66, 600)).toBe(4.5);
    expect(neededContrast(14, 700)).toBe(4.5);
  });

  test("R377: a size or weight off the scale is reported", () => {
    const text = (size: number, weight: number): TextSample => ({
      where: "light 375 /",
      item: "p",
      text: "x",
      color: "rgb(0, 0, 0)",
      layers: [],
      opacity: 1,
      size,
      weight,
    });
    expect(
      typeFailures([12, 13, 14, 15, 16, 21, 24, 30, 42, 46, 56, 64].map((s) => text(s, 600))),
    ).toEqual([]);
    expect(typeFailures([text(20, 400), text(14, 700), text(13.5, 400)])).toHaveLength(3);
  });

  test("R78, R147: a target is 44 px below 700 px and 36 px from it", () => {
    expect([targetNeed(375), targetNeed(699), targetNeed(700), targetNeed(1280)]).toEqual([
      44, 44, 36, 36,
    ]);
    const target = (window: number, height: number): TargetSample => ({
      where: "w",
      window,
      item: "a",
      height,
    });
    expect(targetFailures([target(375, 44), target(1280, 36), target(1280, 44)])).toEqual([]);
    expect(targetFailures([target(375, 36), target(1280, 32)])).toHaveLength(2);
  });
});

describe("what the page shows: layout and styles", () => {
  const row = (patch: object = {}): LayoutRecord =>
    ({
      ...at,
      kind: "row",
      item: "li",
      box: box(1, 299),
      card,
      head: false,
      last: false,
      endsCard: false,
      ...patch,
    }) as LayoutRecord;

  test("R155: a page that scrolls sideways, and a text that leaves its card, are reported", () => {
    expect(layoutFailures([{ ...at, kind: "page", scrollWidth: 375, clientWidth: 375 }])).toEqual(
      [],
    );
    expect(
      layoutFailures([{ ...at, kind: "page", scrollWidth: 420, clientWidth: 375 }]),
    ).toHaveLength(1);
    const inside = (patch: object): LayoutRecord =>
      ({
        ...at,
        kind: "inside",
        item: "span",
        box: box(20, 280),
        card,
        spill: 0,
        ...patch,
      }) as LayoutRecord;
    expect(layoutFailures([inside({})])).toEqual([]);
    expect(layoutFailures([inside({ box: box(20, 320) })])[0]).toContain(
      "sticks out of its card by 20 px",
    );
    expect(layoutFailures([inside({ spill: 40 })])[0]).toContain("text 40 px past its box");
  });

  test("R155: a row runs the card's full width, is tall enough and meets the bottom of a card a list ends", () => {
    expect(layoutFailures([row()])).toEqual([]);
    expect(layoutFailures([row({ box: box(21, 279) })])[0]).toContain("not full width");
    // A column head is no row: it keeps the card's padding and may be shorter, to 36 px.
    expect(layoutFailures([row({ head: true, box: box(21, 279, 0, 36) })])).toEqual([]);
    expect(layoutFailures([row({ head: true, box: box(21, 279, 0, 30) })])[0]).toContain(
      "needs 36",
    );
    expect(layoutFailures([row({ box: box(1, 299, 0, 40) })])[0]).toContain("needs 44");
    const ending = (top: number, bottom: number) =>
      row({ last: true, endsCard: true, box: box(1, 299, top, bottom) });
    expect(layoutFailures([ending(355, 399)])).toEqual([]);
    expect(layoutFailures([ending(336, 380)])[0]).toContain("above its card's bottom edge");
  });

  test("R244: cells that overlap, a figure that wraps and figures that do not end in one column are reported", () => {
    const cells = (second: Box): LayoutRecord => ({
      ...at,
      kind: "cells",
      item: "li",
      cells: [
        { item: "name", box: box(0, 100) },
        { item: "figure", box: second },
      ],
    });
    expect(layoutFailures([cells(box(100, 200))])).toEqual([]);
    expect(layoutFailures([cells(box(60, 200))])[0]).toContain("name and figure overlap");
    const figure = (right: number, height = 20): LayoutRecord => ({
      ...at,
      kind: "figure",
      item: "span",
      column: "c-views#3 in card 1",
      right,
      height,
      lineHeight: 20,
    });
    expect(layoutFailures([figure(200), figure(200.4)])).toEqual([]);
    expect(layoutFailures([figure(200), figure(190)])[0]).toContain("not in one column");
    expect(layoutFailures([figure(200, 40)])[0]).toContain("wraps");
  });

  test("R245: a head shows one short word on a phone and the long words from 700 px, each on one line", () => {
    const cap = (
      narrow: boolean,
      long: boolean,
      short: boolean,
      wrapped = false,
    ): LayoutRecord => ({ where: "w", narrow, kind: "cap", item: "span", long, short, wrapped });
    expect(layoutFailures([cap(true, false, true), cap(false, true, false)])).toEqual([]);
    expect(layoutFailures([cap(true, true, false)])).toHaveLength(1);
    expect(layoutFailures([cap(false, true, true)])).toHaveLength(1);
    expect(layoutFailures([cap(false, true, false, true)])[0]).toContain("wraps");
  });

  test("R377: a corner off the five radii, a card or control with another radius and a stray shadow are reported", () => {
    const radius = (
      value: string,
      role: "card" | "control" | "tab" | "inner" | "" = "",
    ): StyleCheck => ({
      ...at,
      kind: "radius",
      item: "x",
      value,
      role,
    });
    expect(
      styleFailures([
        radius("8px 8px 8px 8px", "card"),
        radius("6px 6px 6px 6px", "control"),
        radius("5px 5px 0px 0px"),
        radius("2px 2px 2px 2px"),
        radius("50% 50% 50% 50%"),
      ]),
    ).toEqual([]);
    for (const old of ["14px 14px 14px 14px", "10px 10px 10px 10px", "4px 4px 4px 4px"])
      expect(styleFailures([radius(old)])[0]).toContain("not one of");
    expect(styleFailures([radius("6px 6px 6px 6px", "card")])[0]).toContain("not 8px 8px 8px 8px");
    expect(
      styleFailures([radius("5px 5px 0px 0px", "tab"), radius("5px 5px 5px 5px", "inner")]),
    ).toEqual([]);
    expect(styleFailures([radius("5px 5px 5px 5px", "tab")])).toHaveLength(1);
    expect(styleFailures([{ ...at, kind: "shadow", item: "a", current: true }])).toEqual([]);
    expect(
      styleFailures([{ ...at, kind: "shadow", item: "div.card", current: false }]),
    ).toHaveLength(1);
  });

  test("R243: a colour, a value, a minimum and a pair of equal sizes are compared with what the look doc says", () => {
    expect(
      styleFailures([
        {
          ...at,
          kind: "colour",
          item: "span.unit",
          what: "colour",
          value: "rgb(91, 100, 115)",
          expected: "rgb(91, 100, 115)",
        },
      ]),
    ).toEqual([]);
    expect(
      styleFailures([
        {
          ...at,
          kind: "colour",
          item: "span.unit",
          what: "colour",
          value: "rgb(0, 0, 0)",
          expected: "rgb(91, 100, 115)",
        },
      ]),
    ).toHaveLength(1);
    expect(
      styleFailures([
        { ...at, kind: "value", item: "a", what: "overlay", value: "none", expected: "none" },
      ]),
    ).toEqual([]);
    expect(
      styleFailures([
        { ...at, kind: "value", item: "a", what: "overlay", value: '""', expected: "none" },
      ]),
    ).toHaveLength(1);
    expect(
      styleFailures([{ ...at, kind: "atleast", item: "a", what: "height", value: 44, min: 44 }]),
    ).toEqual([]);
    expect(
      styleFailures([{ ...at, kind: "atleast", item: "a", what: "height", value: 40, min: 44 }]),
    ).toHaveLength(1);
    expect(
      styleFailures([
        { ...at, kind: "equal", item: "pair", what: "heights", values: [100, 100.5] },
      ]),
    ).toEqual([]);
    expect(
      styleFailures([{ ...at, kind: "equal", item: "pair", what: "heights", values: [100, 130] }]),
    ).toHaveLength(1);
  });
});

describe("what the page shows: motion, focus, readings and the script", () => {
  const entrance = (patch: Partial<AnimationRecord> = {}): AnimationRecord => ({
    item: "section.card",
    name: "rise",
    duration: 200,
    delay: 30,
    easing: ["ease-out"],
    iterations: 1,
    properties: ["opacity", "transform"],
    ...patch,
  });

  test("R146: an entrance is 120 to 400 ms, ease-out, once, on opacity, transform or a clip", () => {
    expect(
      animationFailures([entrance(), entrance({ properties: ["clipPath"], duration: 400 })]),
    ).toEqual([]);
    expect(animationFailures([])[0]).toContain("nothing to read");
    expect(animationFailures([entrance({ duration: 100 })])[0]).toContain("100 ms");
    expect(animationFailures([entrance({ duration: 500 })])[0]).toContain("500 ms");
    expect(animationFailures([entrance({ easing: ["linear"] })])[0]).toContain("not ease-out");
    expect(animationFailures([entrance({ iterations: Number.POSITIVE_INFINITY })])[0]).toContain(
      "repeats",
    );
    expect(animationFailures([entrance({ properties: ["opacity", "height"] })])[0]).toContain(
      "changes height",
    );
    expect(animationFailures([entrance({ delay: 300 })])[0]).toContain("starts after 300 ms");
  });

  test("R77: a transition within 120 ms on a colour passes; a slower or layout one, and any movement under reduced motion, fail", () => {
    expect(
      transitionFailures([{ item: "a", properties: ["background-color"], durations: [120] }]),
    ).toEqual([]);
    expect(
      transitionFailures([{ item: "a", properties: ["background-color"], durations: [300] }])[0],
    ).toContain("300 ms");
    expect(
      transitionFailures([{ item: "a", properties: ["width"], durations: [100] }])[0],
    ).toContain("changes width");
    expect(reducedFailures([])).toEqual([]);
    expect(
      reducedFailures([{ item: "div.card", animation: "rise", transition: "0s" }])[0],
    ).toContain("the animation rise");
    expect(reducedFailures([{ item: "a", animation: "none", transition: "0.12s" }])[0]).toContain(
      "a transition of 0.12s",
    );
  });

  test("R239: an outline is the focus ring only when it is 2 px, drawn and in the accent colour", () => {
    const accent = "rgb(194, 106, 0)";
    expect(ringFault({ style: "solid", width: 2, colour: accent }, accent)).toBeNull();
    expect(ringFault({ style: "none", width: 0, colour: accent }, accent)).toContain(
      "no focus ring",
    );
    expect(ringFault({ style: "solid", width: 1, colour: accent }, accent)).toContain(
      "no focus ring",
    );
    expect(ringFault({ style: "solid", width: 2, colour: "rgb(0, 0, 0)" }, accent)).toContain(
      "not the accent",
    );
  });

  test("R83: a tap fills the readout, and a reading that is shown stays inside the plot", () => {
    const sample = (patch: Partial<ReadingSample> = {}): ReadingSample => ({
      where: "w",
      text: "Peak: Day 3",
      reading: null,
      plot: box(0, 300),
      ...patch,
    });
    expect(readingFailures([sample(), sample({ reading: box(20, 200) })])).toEqual([]);
    expect(readingFailures([sample({ text: " " })])[0]).toContain("empty");
    expect(readingFailures([sample({ reading: box(200, 340) })])[0]).toContain(
      "40 px out of the plot",
    );
  });

  test("R236: a figure reads as a number, and a mark outside its plot or an axis below the peak is reported", () => {
    expect([
      figureValue("4,000"),
      figureValue("1.2K"),
      figureValue("3,482 visits"),
      figureValue("0.004%"),
      figureValue("none"),
    ]).toEqual([4000, 1200, 3482, 0.004, null]);
    const chart = (patch: Partial<ChartSample> = {}): ChartSample => ({
      where: "w",
      item: "svg",
      boxTop: 0,
      boxBottom: 260,
      markTop: 10,
      markBottom: 259.5,
      topLabel: "4,000",
      peak: "3,482 visits",
      ...patch,
    });
    expect(chartFailures([chart(), chart({ peak: null })])).toEqual([]);
    expect(chartFailures([chart({ markTop: -5 })])[0]).toContain("above the plot");
    expect(chartFailures([chart({ markBottom: 270 })])[0]).toContain("below the plot");
    expect(chartFailures([chart({ topLabel: "3,000" })])[0]).toContain("below the peak");
    expect(chartFailures([chart({ topLabel: "" })])[0]).toContain("not a figure");
  });

  test("R86: the filter finds a row past the ten shown, opens the list, shows matches only and puts it back", () => {
    const filter = (patch: Partial<FilterSample> = {}): FilterSample => ({
      shownAtFirst: 10,
      shownTyped: 3,
      matches: 3,
      shownCleared: 10,
      openedByTyping: true,
      openAfterClear: false,
      firstOpen: false,
      hiddenRowFound: true,
      orderFollowsText: true,
      ...patch,
    });
    expect(filterFailures(filter())).toEqual([]);
    expect(filterFailures(filter({ orderFollowsText: false }))[0]).toContain("order links");
    expect(filterFailures(filter({ hiddenRowFound: false }))[0]).toContain("past the first ten");
    expect(filterFailures(filter({ openedByTyping: false }))[0]).toContain("does not open");
    expect(filterFailures(filter({ shownTyped: 43 }))[0]).toContain("43 rows shown for 3 matches");
    expect(filterFailures(filter({ shownCleared: 43, openAfterClear: true }))).toHaveLength(2);
  });

  test("R165: the filter is named, says when nothing matches and hides the Show more row while it narrows", () => {
    const named = (patch: Partial<FilterNameSample> = {}): FilterNameSample => ({
      label: "Filter pages",
      placeholder: "Filter pages",
      missShownAtFirst: false,
      missShownAfterClear: false,
      missShown: true,
      missText: " No page matches ",
      rowsOnMiss: 0,
      moreRowWhileFiltering: false,
      ...patch,
    });
    expect(filterNameFailures(named())).toEqual([]);
    expect(filterNameFailures(named({ label: "Search" }))[0]).toContain("label");
    expect(filterNameFailures(named({ placeholder: "" }))[0]).toContain("placeholder");
    expect(filterNameFailures(named({ missShown: false }))[0]).toContain("no no-match line");
    expect(filterNameFailures(named({ missText: "None" }))[0]).toContain("None");
    expect(filterNameFailures(named({ rowsOnMiss: 2 }))[0]).toContain("2 rows shown");
    expect(filterNameFailures(named({ missShownAtFirst: true }))).toHaveLength(1);
    expect(filterNameFailures(named({ missShownAfterClear: true }))).toHaveLength(1);
    expect(filterNameFailures(named({ moreRowWhileFiltering: true }))[0]).toContain("Show more");
  });

  test("R165, R162: a Show more row opens and closes the rest, names what it does and rings on the keyboard's focus", () => {
    const accent = "rgb(0, 100, 200)";
    const ring = { style: "solid", width: 2, colour: accent };
    const list = (patch: Partial<MoreSample> = {}): MoreSample => ({
      list: "Pages",
      closedRows: 10,
      openRows: 25,
      closedAgainRows: 10,
      offersMoreWhenClosed: true,
      offersFewerWhenOpen: true,
      ring,
      ...patch,
    });
    expect(moreFailures(list(), accent)).toEqual([]);
    expect(moreFailures(list({ openRows: 10 }), accent)[0]).toContain("opens no rows");
    expect(moreFailures(list({ closedAgainRows: 25 }), accent)[0]).toContain("after closing");
    expect(moreFailures(list({ offersMoreWhenClosed: false }), accent)[0]).toContain("offer more");
    expect(moreFailures(list({ offersFewerWhenOpen: false }), accent)[0]).toContain("offer fewer");
    expect(moreFailures(list({ ring: null }), accent)[0]).toContain("no checkbox");
    expect(moreFailures(list({ ring: { ...ring, style: "none" } }), accent)[0]).toContain(
      "no focus ring",
    );
  });

  test("R178, R179: the header offers only the link to the other theme, and a picked theme sets the colour scheme", () => {
    const light = { dark: "inline-flex", light: "none", scheme: "light" };
    const dark = { dark: "none", light: "inline-flex", scheme: "dark" };
    expect(themeButtonFailures("light", light, "light", true)).toEqual([]);
    expect(themeButtonFailures("dark", dark, "dark", true)).toEqual([]);
    expect(
      themeButtonFailures("system", { ...light, scheme: "light dark" }, "light", false),
    ).toEqual([]);
    expect(themeButtonFailures("light", dark, "light", false)).toHaveLength(2);
    expect(themeButtonFailures("light", { ...light, dark: "none" }, "light", false)[0]).toContain(
      "not shown",
    );
    expect(themeButtonFailures("light", { ...light, scheme: "dark" }, "light", true)[0]).toContain(
      "colour scheme",
    );
  });

  test("R231: only a page of this origin without a modifier, window or download is taken by the script", () => {
    expect(
      clickFailures([
        { name: "a page", expected: true, intercepted: true },
        { name: "a CSV", expected: false, intercepted: false },
      ]),
    ).toEqual([]);
    expect(clickFailures([{ name: "a CSV", expected: false, intercepted: true }])[0]).toBe(
      "a CSV was swapped in, expected the other",
    );
    expect(clickFailures([{ name: "a page", expected: true, intercepted: false }])[0]).toBe(
      "a page was left to load, expected the other",
    );
  });

  test("R257: a hidden dates line, one without the comparison and one wider than the window are reported", () => {
    const ok = {
      shown: true,
      text: "1 to 30 Nov · against 1 to 30 Oct",
      width: 343,
      scrollWidth: 343,
      window: 375,
    };
    expect(datesFailures("375 px", ok)).toEqual([]);
    expect(datesFailures("375 px", { ...ok, shown: false })).toHaveLength(1);
    expect(datesFailures("375 px", { ...ok, text: "1 to 30 Nov" })).toHaveLength(1);
    expect(datesFailures("375 px", { ...ok, scrollWidth: 500 })).toHaveLength(1);
  });

  test("R365: a control in the wrong place or shown twice, a range row away from the band, a bar off the bottom and a target under 44 px below 700 px are reported", () => {
    const at = (width: number) => {
      const { header, below } = chromeExpected(width);
      const controls = [
        ...header.split(",").map((name) => ({ name, where: "header" as const })),
        ...(below === "none"
          ? []
          : below.split(",").map((name) => ({ name, where: "below" as const }))),
      ];
      return { width, controls, targets: [{ item: "a", height: 44 }], rowGap: 0, barOffset: 0 };
    };
    for (const width of [375, 700, 1023, 1024, 1280])
      expect(chromeFailures("w", at(width))).toEqual([]);
    // The frames: the range in the header from 1024 px, the bar at the bottom below 700 px, the tabs from 700 px.
    expect(chromeExpected(699)).toEqual({ header: "share,switcher,theme", below: "range,tabbar" });
    expect(chromeExpected(700)).toEqual({
      header: "brand,share,switcher,tabs,theme",
      below: "range",
    });
    expect(chromeExpected(1023).below).toBe("range");
    expect(chromeExpected(1024)).toEqual({
      header: "brand,range,share,switcher,tabs,theme",
      below: "none",
    });
    // The controls of a phone at 1280 px, a copy shown twice, one missing.
    expect(chromeFailures("w", { ...at(375), width: 1280 })).toHaveLength(2);
    const wide = at(1280);
    expect(
      chromeFailures("w", {
        ...wide,
        controls: [...wide.controls, { name: "theme", where: "header" }],
      }),
    ).toHaveLength(1);
    expect(chromeFailures("w", { ...wide, controls: wide.controls.slice(1) })).toHaveLength(1);
    // A gap above the row, a bar off the bottom, a short target below 700 px and not from it.
    expect(chromeFailures("w", { ...at(375), rowGap: 12 })).toHaveLength(1);
    expect(chromeFailures("w", { ...at(375), barOffset: -20 })).toHaveLength(1);
    expect(chromeFailures("w", { ...at(375), targets: [{ item: "a", height: 40 }] })).toHaveLength(
      1,
    );
    expect(chromeFailures("w", { ...at(700), targets: [{ item: "a", height: 40 }] })).toEqual([]);
  });
});

describe("the incomplete figures and the empty cards", () => {
  test("R259: the note must read N of M hours with N at most M, and link to Collection status", () => {
    const link = { href: "/status", text: "Collection status →" };
    const text = "Incomplete: 5 of 720 hours in this range were not collected. Collection status →";
    expect(incompleteNoteFailures("overview", { text, link })).toEqual([]);
    expect(incompleteNoteFailures("overview", null)).toHaveLength(1);
    expect(
      incompleteNoteFailures("overview", {
        text: "Incomplete: some data in this range was not collected.",
        link,
      }),
    ).toHaveLength(1);
    expect(incompleteNoteFailures("overview", { text, link: null })).toHaveLength(1);
    expect(
      incompleteNoteFailures("overview", { text, link: { href: "/elsewhere", text: link.text } }),
    ).toHaveLength(1);
    expect(
      incompleteNoteFailures("overview", {
        text: text.replace("5 of 720", "900 of 720"),
        link,
      }),
    ).toHaveLength(1);
  });

  test("R41: a mark within 1 px of its text's cap-height middle passes; one 2.5 px low fails, and no mark checks nothing", () => {
    expect(markCentreFailures("overview", [{ figure: "21,025", offset: 0.4 }])).toEqual([]);
    expect(markCentreFailures("overview", [{ figure: "21,025", offset: 2.5 }])).toEqual([
      'overview: the mark after "21,025" sits 2.5 px low',
    ]);
    expect(markCentreFailures("overview", [{ figure: "723", offset: -1.5 }])[0]).toContain("high");
    expect(markCentreFailures("overview", [])[0]).toContain("nothing was checked");
  });

  test("R260: a mark level with the last line of its figure passes; one below it, on a line of its own, fails", () => {
    const level = {
      figure: "63,896",
      markTop: 40,
      markBottom: 52,
      figureTop: 36,
      figureBottom: 60,
    };
    expect(markFailures("320 px", [level])).toEqual([]);
    expect(markFailures("320 px", [{ ...level, markTop: 64, markBottom: 76 }])).toHaveLength(1);
    expect(markFailures("320 px", [])).toHaveLength(1);
  });

  test("R261: an empty card says one sentence and links to Collection status unless time is the cause", () => {
    const link = { href: "/status", text: "Collection status →" };
    const referrers = {
      title: "Referrers",
      text: "Needs Cloudflare Web Analytics on this site. Collection status →",
      links: [link],
    };
    expect(emptyCardFailures("site", [referrers])).toEqual([]);
    expect(emptyCardFailures("site", [{ ...referrers, links: [] }])).toHaveLength(1);
    expect(
      emptyCardFailures("site", [
        { title: "Pages", text: "No whole UTC day of this range has ended yet.", links: [] },
      ]),
    ).toEqual([]);
    expect(
      emptyCardFailures("site", [
        { ...referrers, text: "Not collected. No data is stored. Collection status →" },
      ]),
    ).toHaveLength(1);
    expect(emptyCardFailures("site", [])).toHaveLength(1);
  });
});

describe("the band and the 24 hours view", () => {
  const label = { text: "No data before 12 Jun", shown: true, width: 132, room: 164, inside: true };
  const band = { bands: 1, boxesInBand: 0, labels: [label] };
  test("R272: one band, one shown label reading No data before and a date, and no box in the band", () => {
    expect(bandFailures("site", band)).toEqual([]);
    expect(bandFailures("site", { ...band, bands: 0 })).toHaveLength(1);
    expect(bandFailures("site", { ...band, bands: 2 })).toHaveLength(1);
    expect(bandFailures("site", { ...band, boxesInBand: 3 })).toHaveLength(1);
    expect(bandFailures("site", { ...band, labels: [] })).toHaveLength(1);
    expect(
      bandFailures("site", { ...band, labels: [...band.labels, ...band.labels] }),
    ).toHaveLength(1);
    expect(bandFailures("site", { ...band, labels: [{ ...label, shown: false }] })).toHaveLength(1);
    expect(bandFailures("site", { ...band, labels: [{ ...label, text: "no data" }] })).toHaveLength(
      1,
    );
  });

  test("R272: the label sits in the band wherever the band holds it with 8 px either side, as frame M9 draws it", () => {
    // The phone 12 months view: a 164 px band, a 132 px label set above the plot.
    expect(bandFailures("375 px", { ...band, labels: [{ ...label, inside: false }] })).toHaveLength(
      1,
    );
    // A band too narrow for the label and its margins: above the plot is right.
    expect(
      bandFailures("375 px", { ...band, labels: [{ ...label, room: 140, inside: false }] }),
    ).toEqual([]);
    expect(
      bandFailures("375 px", { ...band, labels: [{ ...label, room: 148, inside: false }] }),
    ).toHaveLength(1);
  });

  test("R266: on a phone the Today so far label, figure and change share a line and the usual figure starts under the label", () => {
    const today = {
      label: { top: 100, bottom: 118, left: 33 },
      figure: { top: 96, bottom: 122, left: 128 },
      change: { top: 101, bottom: 117, left: 230 },
      usual: { top: 126, bottom: 144, left: 33 },
    };
    expect(todayFailures("375 px", today)).toEqual([]);
    expect(todayFailures("375 px", { ...today, change: null, usual: null })).toEqual([]);
    // The stacked card this replaced: the figure on a line under the label.
    expect(
      todayFailures("375 px", {
        label: { top: 100, bottom: 118, left: 33 },
        figure: { top: 124, bottom: 150, left: 33 },
        change: { top: 129, bottom: 145, left: 135 },
        usual: { top: 154, bottom: 172, left: 33 },
      }),
    ).toHaveLength(1);
    expect(
      todayFailures("375 px", { ...today, change: { top: 126, bottom: 142, left: 33 } }),
    ).toHaveLength(1);
    expect(
      todayFailures("375 px", { ...today, usual: { top: 101, bottom: 117, left: 280 } }),
    ).toHaveLength(2);
    expect(todayFailures("375 px", { ...today, figure: null })).toHaveLength(1);
  });

  test("R266: the overview footer's sentence and link share a line where the footer holds both, as frame M1 draws it", () => {
    const sentence = { top: 1180, bottom: 1198, left: 16 };
    const below = { top: 1210, bottom: 1228, left: 16 };
    const fits = { needed: 330, room: 343 };
    expect(
      overviewFooterFailures("375 px", {
        sentence,
        link: { top: 1180, bottom: 1198, left: 262 },
        ...fits,
      }),
    ).toEqual([]);
    expect(overviewFooterFailures("375 px", { sentence, link: below, ...fits })).toHaveLength(1);
    // Wider fonts (a Linux runner): the two do not fit, so the link may take the next line.
    expect(
      overviewFooterFailures("375 px", { sentence, link: below, needed: 372, room: 343 }),
    ).toEqual([]);
    expect(overviewFooterFailures("375 px", { sentence, link: null, ...fits })).toHaveLength(1);
  });

  test("R276: a phone grid names the weekdays in two letters and states the busiest weekday and hour", () => {
    const grid = {
      days: ["Mo", "Tu", "We", "Th", "Fr", "Sa", "Su"],
      busiest: "Busiest: Mon, 10:00",
      busiestShown: true,
      cells: 168,
    };
    expect(hoursGridFailures("375 px", grid)).toEqual([]);
    expect(
      hoursGridFailures("375 px", {
        ...grid,
        days: ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"],
      }),
    ).toHaveLength(1);
    expect(hoursGridFailures("375 px", { ...grid, busiestShown: false })).toHaveLength(1);
    expect(hoursGridFailures("375 px", { ...grid, busiest: "Busiest:" })).toHaveLength(1);
    expect(hoursGridFailures("375 px", { ...grid, cells: 0 })).toHaveLength(1);
  });

  const view = {
    listCards: [],
    emptyCards: 0,
    note: {
      text: "Pages, referrers, countries, devices and browsers are counted per whole UTC day, and no day of this range has ended yet. See the last 7 days →",
      links: [{ href: "/site/example.com?range=7d", text: "See the last 7 days →" }],
    },
    ticks: [
      { text: "14 Jun, 12:00", shown: true },
      { text: "00:00", shown: true },
      { text: "11:00", shown: true },
    ],
  };
  test("R273: no list card, one sentence with a link to 7 days, and three hour labels", () => {
    expect(hoursViewFailures("1280 px", view, true)).toEqual([]);
    expect(hoursViewFailures("1280 px", { ...view, listCards: ["referrers"] }, true)).toHaveLength(
      1,
    );
    expect(hoursViewFailures("1280 px", { ...view, emptyCards: 1 }, true)).toHaveLength(1);
    expect(hoursViewFailures("1280 px", { ...view, note: null }, true)).toHaveLength(1);
    expect(
      hoursViewFailures("1280 px", { ...view, note: { ...view.note, links: [] } }, true),
    ).toHaveLength(1);
    expect(
      hoursViewFailures(
        "1280 px",
        { ...view, ticks: [view.ticks[0], view.ticks[2]] as typeof view.ticks },
        true,
      )[0],
    ).toContain("2 axis labels, not three");
    expect(
      hoursViewFailures(
        "1280 px",
        {
          ...view,
          ticks: [
            { text: "14 Jun, 22:00", shown: true },
            { text: "21:00", shown: true },
          ],
        },
        true,
      ),
    ).toEqual([]);
    expect(
      hoursViewFailures(
        "1280 px",
        { ...view, ticks: [{ text: "14 Jun", shown: true }, ...view.ticks.slice(1)] },
        true,
      ),
    ).toHaveLength(1);
  });
  test("R273: on a phone the middle label may be hidden but still reads midnight", () => {
    const hidden = [view.ticks[0], { text: "", shown: false }, view.ticks[2]];
    expect(
      hoursViewFailures("375 px", { ...view, ticks: hidden as typeof view.ticks }, false),
    ).toEqual([]);
    const wrong = [view.ticks[0], { text: "05:00", shown: true }, view.ticks[2]];
    expect(
      hoursViewFailures("375 px", { ...view, ticks: wrong as typeof view.ticks }, false),
    ).toHaveLength(1);
  });
});

describe("the peak mark check", () => {
  const seen = (over: Partial<PeakSeen> = {}): PeakSeen => ({
    ringX: 200,
    ringY: 150,
    ringR: 4,
    tagLeft: 210,
    tagRight: 290,
    tagTop: 138,
    tagBottom: 162,
    plotLeft: 100,
    plotRight: 600,
    plotTop: 100,
    plotBottom: 340,
    cardLeft: 80,
    cardRight: 620,
    cardTop: 60,
    cardBottom: 400,
    ...over,
  });

  test("R317: a tag level with the ring and 10 px from its centre passes, on either side", () => {
    expect(peakMarkFailures(seen())).toEqual([]);
    expect(peakMarkFailures(seen({ tagLeft: 110, tagRight: 190 }))).toEqual([]);
  });

  test("R320: near the plot's top the tag's top is on the edge; above it, outside the plot or off its place are reported", () => {
    const top = { ringY: 102, tagTop: 100, tagBottom: 124 };
    expect(peakMarkFailures(seen(top))).toEqual([]);
    expect(peakMarkFailures(seen({ ...top, tagTop: 90, tagBottom: 114 }))[0]).toContain(
      "not inside the plot",
    );
    expect(peakMarkFailures(seen({ ringY: 150, tagTop: 100, tagBottom: 124 }))[0]).toContain(
      "not level",
    );
    expect(peakMarkFailures(seen({ ringY: 63 })).join()).toContain("ring is not inside the card");
    expect(peakMarkFailures(seen({ tagLeft: 230, tagRight: 310 })).join()).toContain(
      "from the ring's centre",
    );
    expect(peakMarkFailures(seen({ tagRight: 640 })).join()).toContain("not inside the plot");
  });
});
