import { describe, expect, test } from "bun:test";
import { CSS } from "./assets";
import { ALLOW_LIMIT, lintStyle } from "./style-lint";

const reasons = (css: string) => lintStyle(css).map((f) => f.reason);

describe("the style sheet and its tokens", () => {
  test("R246: the style sheet writes no raw type, spacing or radius outside its tokens", () => {
    expect(lintStyle(CSS)).toEqual([]);
  });

  test("R246: the tokens are declared once in the root block", () => {
    const root = CSS.slice(0, CSS.indexOf("\n}\n"));
    for (const token of [
      "--text-axis: 12px",
      "--text-meta: 13px",
      "--text-body: 14px",
      "--text-row: 15px",
      "--text-title: 16px",
      "--text-figure: 21px",
      "--text-key: 24px",
      "--weight-regular: 400",
      "--weight-strong: 600",
      "--sp-2: 2px",
      "--sp-40: 40px",
      "--card-pad-y: var(--sp-16)",
      "--card-gap: var(--sp-16)",
      "--radius-card: 8px",
      "--radius-control: 6px",
      "--radius-inner: 5px",
      "--radius-mark: 2px",
      "--leading-axis: 16px",
      "--leading-meta: 18px",
      "--leading-line: 20px",
      "--tracking-caps: 0.72px",
      "--tracking-key: -0.24px",
      "--page-max: 1120px",
      "--dur-fade: 120ms",
      "--dur-grow: 220ms",
    ]) {
      expect(root).toContain(token);
    }
    expect(CSS).toContain("--card-pad-x: var(--sp-20)");
  });

  test("R247: a raw padding is rejected", () => {
    const found = lintStyle(".a { padding: 7px; }");
    expect(found).toHaveLength(1);
    expect(found[0]?.line).toBe(1);
    expect(found[0]?.text).toBe("padding: 7px");
  });

  test("R247: a raw margin, gap or offset is rejected, a negative one too", () => {
    expect(reasons(".a { margin: -8px 0; }")).toHaveLength(1);
    expect(reasons(".a { gap: 0 3px; }")).toHaveLength(1);
    expect(reasons(".a { top: 4px; }")).toHaveLength(1);
    expect(reasons(".a { padding-inline: 1rem; }")).toHaveLength(1);
  });

  test("R247: a font size outside the tokens is rejected", () => {
    expect(reasons(".a { font-size: 15px; }")).toHaveLength(1);
    expect(reasons(".a { font-size: 1.1em; }")).toHaveLength(1);
    expect(reasons(".a { font-size: var(--text-huge); }")).toHaveLength(1);
    expect(reasons(".a { font-size: var(--text-meta); }")).toEqual([]);
  });

  test("R247: a numeric font weight is rejected", () => {
    expect(reasons(".a { font-weight: 700; }")).toHaveLength(1);
    expect(reasons(".a { font-weight: 600; }")).toHaveLength(1);
    expect(reasons(".a { font: 600 16px/1.25 var(--font); }")).toHaveLength(1);
    expect(reasons(".a { font-weight: var(--weight-strong); }")).toEqual([]);
  });

  test("R247: a raw radius is rejected", () => {
    expect(reasons(".a { border-radius: 12px; }")).toHaveLength(1);
    expect(reasons(".a { border-top-left-radius: 4px; }")).toHaveLength(1);
    expect(reasons(".a { border-radius: var(--radius-card); }")).toEqual([]);
    expect(reasons(".a { border-radius: 50%; }")).toEqual([]);
  });

  test("R247: a raw line height, letter spacing or transform offset is rejected", () => {
    expect(reasons(".a { line-height: 22px; }")).toHaveLength(1);
    expect(reasons(".a { letter-spacing: 2px; }")).toHaveLength(1);
    expect(reasons(".a { transform: translateY(6px); }")).toHaveLength(1);
    expect(
      reasons(".a { line-height: var(--leading-axis); letter-spacing: var(--tracking-caps); }"),
    ).toEqual([]);
  });

  test("R247: a raw length in a custom property outside the token block is rejected", () => {
    const found = lintStyle(".x { --pad: 9px; padding: var(--pad); }");
    expect(found.map((f) => f.text)).toEqual(["--pad: 9px"]);
    expect(reasons(":root { --sp-9: 9px; }\n.x { --pad: 9px; }")).toHaveLength(1);
    expect(reasons(":root { --a: 1px; }\n:root { --b: 2px; }")).toHaveLength(1);
    expect(
      reasons(":root { --a: 0; }\n@media (min-width: 700px) { :root { --pad: 9px; } }"),
    ).toHaveLength(1);
  });

  test("R247: a property name in capitals is read like one in lower case", () => {
    const found = lintStyle(".a { PADDING: 9px; Font-Weight: 700; }");
    expect(found.map((f) => f.text)).toEqual(["PADDING: 9px", "Font-Weight: 700"]);
    expect(reasons(".a { padding: 9PX; }")).toHaveLength(1);
  });

  test("R247: a comment or an allow marker before a declaration does not hide it", () => {
    expect(reasons(".a { /* allow: nothing follows */ padding: 7px; }")).toHaveLength(1);
    expect(reasons(".a { /* note */ padding: 7px; }")).toHaveLength(1);
  });

  test("R247: a raw length in any other property is rejected, in a nested rule too", () => {
    expect(reasons(".a { text-underline-offset: 4px; }")).toHaveLength(1);
    expect(reasons(".a { vertical-align: 1px; }")).toHaveLength(1);
    expect(reasons(".a { box-shadow: 0 1px 2px red; }")).toHaveLength(1);
    expect(reasons("@keyframes k { from { transform: translateY(4px); } }")).toHaveLength(1);
    expect(reasons("@media (min-width: 700px) { .a { clip-path: inset(-4px); } }")).toHaveLength(1);
  });

  test("R247: a finding names the line of the declaration", () => {
    const found = lintStyle(".a {\n  margin: 0;\n}\n.b {\n  padding: 5px;\n}");
    expect(found.map((f) => f.line)).toEqual([5]);
  });

  test("R247: tokens, zero, percentages and auto pass", () => {
    const css =
      ".a { padding: 0 var(--sp-12) calc(var(--sp-4) * 2); margin: 0 auto; gap: var(--card-gap); }" +
      ".b { margin-inline: calc(-1 * var(--sp-8)); left: 50%; font: var(--weight-strong) var(--text-body)/1.5 var(--font); }";
    expect(lintStyle(css)).toEqual([]);
  });

  test("R247: a border or outline of up to 3px passes, a wider one fails", () => {
    expect(
      reasons(".a { border: 1px solid red; outline: 2px solid red; outline-offset: 2px; }"),
    ).toEqual([]);
    expect(reasons(".a { border-bottom: 3px solid transparent; }")).toEqual([]);
    expect(reasons(".a { border-left: 4px solid red; }")).toHaveLength(1);
  });

  test("R247: box and chart dimensions pass", () => {
    const css =
      ".a { width: 128px; height: 70px; min-width: 40px; max-height: 240px; flex-basis: 96px; }" +
      ".b { grid-template-columns: 28px minmax(0, 1fr) 96px; stroke-width: 1.5px; rx: 3px; }";
    expect(lintStyle(css)).toEqual([]);
  });

  test("R377: a raw duration in a transition, an animation or a custom property is rejected", () => {
    expect(reasons(".a { transition: background-color 120ms ease-out; }")).toEqual([
      "raw duration, use a duration token",
    ]);
    expect(reasons(".a { animation: rise .2s ease-out; }")).toHaveLength(1);
    expect(reasons(".a { animation-delay: 30ms; }")).toHaveLength(1);
    expect(reasons(".a { --wait: 1s; }")).toHaveLength(1);
    expect(
      lintStyle(
        ":root { --dur-fade: 120ms; } .a { transition: color var(--dur-fade) ease-out; animation-delay: calc(2 * var(--dur-fade)); }",
      ),
    ).toEqual([]);
  });

  test("R376: the descriptors of a font face are not read, and a rule after it is", () => {
    const face =
      '@font-face { font-family: Inter; font-weight: 600; font-display: swap; src: url("/assets/inter-600.woff2") format("woff2"); }';
    expect(lintStyle(face)).toEqual([]);
    expect(reasons(`${face} .a { font-weight: 600; }`)).toEqual([
      "font weight outside the weight tokens",
    ]);
  });

  test("R247: a media query breakpoint in px passes", () => {
    expect(lintStyle("@media (min-width: 700px) { .a { margin: 0; } }")).toEqual([]);
    expect(lintStyle("@media (width < 700px) { .a { margin: 0; } }")).toEqual([]);
  });

  test("R247: a declaration with an allow comment passes", () => {
    const css =
      ".a { padding-bottom: calc(var(--sp-14) - 3px); /* allow: a 3px border is part of it */ }";
    expect(lintStyle(css)).toEqual([]);
    expect(reasons(".a { padding-bottom: calc(var(--sp-14) - 3px); }")).toHaveLength(1);
    expect(reasons(".a { padding: 7px; /* allow: */ }")).toHaveLength(1);
  });

  test("R247: a plain comment does not hide a raw size", () => {
    expect(reasons(".a { padding: 7px; /* fine */ }")).toHaveLength(1);
  });

  test("R247: the style sheet has at most ten allow comments, and more are rejected", () => {
    expect((CSS.match(/\/\*\s*allow:/g) ?? []).length).toBeLessThanOrEqual(ALLOW_LIMIT);
    const one = ".a { padding: 7px; /* allow: reason */ }\n";
    expect(lintStyle(one.repeat(ALLOW_LIMIT))).toEqual([]);
    const over = lintStyle(one.repeat(ALLOW_LIMIT + 1));
    expect(over.map((f) => f.reason)).toEqual([`more than ${ALLOW_LIMIT} allow comments`]);
    expect(over[0]?.line).toBe(ALLOW_LIMIT + 1);
  });
});
