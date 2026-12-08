import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { CSS, MARK } from "./assets";
import { renderLegend } from "./chart";
import { UTC_NOTE } from "./layout";
import { seedStatuses, seedTraffic, seedWatched } from "./seed";
import { renderStateMark } from "./state-mark";
import { type Fixture, fixture, request, SITES } from "./test-support";

let fx: Fixture;
beforeEach(() => {
  fx = fixture();
});
afterEach(() => fx.close());

async function get(path: string) {
  const response = fx.handler()(request(path));
  return { response, body: await response.text() };
}

type Token = (typeof NAMES)[number];

/** The token table of docs/design.md, written out here on its own so a slip in tokens.ts shows. */
const NAMES = [
  "bg",
  "card",
  "line",
  "row",
  "line2",
  "grid",
  "text",
  "muted",
  "accent",
  "soft",
  "bar",
  "pos",
  "neg",
  "good",
  "warn",
  "bad",
  "warnbg",
  "warnline",
  "seg",
  "segon",
  "hover",
  "previous",
  "share1",
  "share2",
  "share3",
  "share4",
  "share5",
  "hours1",
  "hours2",
  "hours3",
  "hours4",
  "hours5",
  "c2xx",
  "c3xx",
  "c4xx",
  "c5xx",
] as const;
const ROWS = `
bg f5f6f8 0e1116
card ffffff 151a21
line e1e4e9 252c36
row f0f1f4 1e242d
line2 c6ccd5 3b4452
grid eceef2 1c222a
text 141920 e8ebf0
muted 5b6473 8f98a7
accent c26a00 f2b33d
soft f3eee6 2b2417
bar cc7d22 a8781f
pos 157a4c 4cc38a
neg bf2f2a f26b63
good 157a4c 4cc38a
warn a35a00 f0a53e
bad bf2f2a f26b63
warnbg fdf4e7 231c11
warnline e8c48f 5a4220
seg e9ebef 1e242d
segon ffffff 2a313c
hover edf0f5 222a35
previous 8c94a1 6c7584
share1 c26a00 f2b33d
share2 d9913a c48a2a
share3 e8b878 8f6826
share4 f2d7b0 5c4520
share5 c6ccd5 3b4452
hours1 f0f1f4 1e242d
hours2 f5dcb5 3d3020
hours3 e9b46a 6b5023
hours4 d98d2a b07f2c
hours5 c26a00 f2b33d
c2xx 6fb894 3f9a6e
c3xx c6ccd5 3b4452
c4xx e0a24a c4862e
c5xx bf2f2a e0544c`;
const LIGHT = {} as Record<Token, string>;
const DARK = {} as Record<Token, string>;
for (const line of ROWS.trim().split("\n")) {
  const [name, light, dark] = line.split(" ") as [Token, string, string];
  LIGHT[name] = `#${light}`;
  DARK[name] = `#${dark}`;
}
const TOKENS = [...NAMES];

/** The two token blocks: the light values at the top, the dark values in the colour-scheme query. */
function tokenBlocks(css: string): { light: string; dark: string; picked: string } {
  const start = css.indexOf("@media (prefers-color-scheme: dark)");
  const rootEnd = css.indexOf("}", css.indexOf(":root"));
  const picked = css.indexOf(":root.dark {");
  return {
    light: css.slice(0, rootEnd),
    dark: css.slice(start, css.indexOf("\n}\n", start)),
    // R177: a picked dark theme is a class on the root holding the same dark values.
    picked: css.slice(picked, css.indexOf("\n}\n", picked)),
  };
}

function declared(block: string): Record<string, string> {
  const found: Record<string, string> = {};
  for (const m of block.matchAll(/--([a-z0-9]+): ([^;]+);/g)) {
    const [name, value] = [m[1] ?? "", m[2] ?? ""];
    if (TOKENS.includes(name as Token)) {
      // A token is a six-digit hex value: no short form, no colour name.
      expect(value).toMatch(/^#[0-9a-f]{6}$/);
      found[name] = value;
    } else {
      expect(["font", "gutter", "target"]).toContain(name);
    }
  }
  return found;
}

function channel(hex: string, at: number): number {
  const c = Number.parseInt(hex.slice(at, at + 2), 16) / 255;
  return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

function luminance(hex: string): number {
  return 0.2126 * channel(hex, 1) + 0.7152 * channel(hex, 3) + 0.0722 * channel(hex, 5);
}

function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return ((hi ?? 0) + 0.05) / ((lo ?? 0) + 0.05);
}

/** The style sheet without its two token blocks: only rules are left. */
function rulesOf(css: string): string {
  const start = css.indexOf("@media (prefers-color-scheme: dark)");
  const picked = css.indexOf(":root.dark {");
  const darkEnd = css.indexOf("\n}\n", picked) + 3;
  return css.slice(css.indexOf("}", css.indexOf(":root")) + 1, start) + css.slice(darkEnd);
}

describe("the look", () => {
  test("R73: the style sheet uses only the colours of the token table, in light and dark", () => {
    const { light, dark, picked } = tokenBlocks(CSS);
    expect(declared(light)).toEqual(LIGHT);
    expect(declared(dark)).toEqual(DARK);
    expect(declared(picked)).toEqual(DARK);
    // Outside the two token blocks no colour value is written.
    const rules = rulesOf(CSS);
    expect(rules).not.toMatch(/#[0-9a-fA-F]{3,8}\b|\b(rgb|hsl|hwb|lab|lch|oklab|oklch)a?\(/);
    for (const m of rules.matchAll(
      /(?:color|background|fill|stroke|border[a-z-]*|outline|box-shadow): ([^;}]*)/g,
    )) {
      expect(m[1]).not.toMatch(/\b(red|green|blue|black|white|gray|grey|orange|yellow)\b/);
    }
    // A tint is a mix of listed tokens, or of one token with transparent.
    const mixes = [...CSS.matchAll(/color-mix\(([^;]*?\))\s*[;}]/g)];
    expect(mixes.length).toBeGreaterThan(0);
    for (const m of mixes) {
      const args = m[1] ?? "";
      expect(args).toMatch(/^in srgb, /);
      for (const name of args.matchAll(/var\(--([a-z0-9]+)\)/g)) {
        expect(TOKENS).toContain((name[1] ?? "") as Token);
      }
    }
    // Dark follows the browser: no switch and no attribute that forces a theme.
    expect(CSS).not.toMatch(/data-theme|\[data-/);
  });

  test("R74: each state mark carries its shape and its word", () => {
    const shapes = { good: "<circle", warn: "<circle", bad: "<circle" } as const;
    for (const state of ["good", "warn", "bad"] as const) {
      const visible = renderStateMark(state, "word").toString();
      expect(visible).toContain(`class="state ${state}"`);
      expect(visible).toContain(shapes[state]);
      expect(visible).toContain('viewBox="0 0 8 8"');
      expect(visible.endsWith("</svg>word")).toBe(true);
      const hidden = renderStateMark(state, "word", false).toString();
      expect(hidden).toContain('<span class="visually-hidden">word</span>');
    }
    expect(CSS).toContain(".state.good { fill: var(--good); }");
    // A status class that is a state keeps its shape and its word in a legend.
    const legend = renderLegend([
      { cls: "c2xx", label: "2xx" },
      { cls: "c4xx", label: "4xx" },
      { cls: "c5xx", label: "5xx" },
    ]).toString();
    expect(legend).toContain("<circle");
    expect(legend).toContain('class="state warn"');
    expect(legend).toContain('class="state bad"');
    expect(legend).toContain("2xx</li>");
    expect(legend).not.toContain('class="dot');
  });

  test("R75: every text and background pair reaches 4.5:1 in both themes", () => {
    const { light, dark } = tokenBlocks(CSS);
    for (const [colours, tokens] of [
      [declared(light), LIGHT],
      [declared(dark), DARK],
    ] as const) {
      expect(colours).toEqual(tokens);
      // R75 (amended by I6): the state colours are also text colours, for the state words of Health only.
      for (const text of ["text", "muted", "pos", "neg", "good", "warn", "bad"] as const) {
        for (const ground of ["bg", "card"] as const) {
          expect(contrast(tokens[text], tokens[ground])).toBeGreaterThanOrEqual(4.5);
        }
      }
    }
    // Only text, muted and the change colours are text colours: the accent and the state colours carry no words.
    for (const rule of CSS.split("\n")) {
      for (const m of rule.matchAll(/(?<![-a-z])color: var\(--([a-z0-9]+)\)/g)) {
        if (m[1] === "accent") expect(rule.startsWith(".mark {")).toBe(true);
        // R75 (amended by I6): the state word of a Health card and of its heading row take the state colour.
        else if (rule.startsWith(".hl-s-"))
          expect(["good", "warn", "bad", "muted"]).toContain(m[1] ?? "");
        else expect(["text", "muted", "pos", "neg"]).toContain(m[1] ?? "");
      }
    }
    expect(CSS).toContain(".mark { color: var(--accent); }");
  });

  test("R77: outside the no-preference query there is no animation and no transition above 120 ms, and none under reduced motion", () => {
    const start = CSS.indexOf("@media (prefers-reduced-motion: no-preference) {");
    const outside =
      CSS.slice(0, start) + CSS.slice(CSS.indexOf(String.fromCharCode(10, 125, 10), start));
    expect(outside).not.toMatch(/animation|@keyframes|scroll-behavior/);
    const durations = [...outside.matchAll(/transition: ([^;]*);/g)].flatMap((m) =>
      [...(m[1] ?? "").matchAll(/(\d+(?:\.\d+)?)(m?s)\b/g)].map((d) =>
        d[2] === "s" ? Number(d[1]) * 1000 : Number(d[1]),
      ),
    );
    expect(durations.length).toBeGreaterThan(0);
    for (const ms of durations) expect(ms).toBeLessThanOrEqual(120);
    expect(CSS).not.toMatch(/transition: [^;]*(transform|all|width|height|top|left)/);
    expect(CSS).toMatch(
      /@media \(prefers-reduced-motion: reduce\) \{\s*\*, \*::before, \*::after { transition: none !important; }/,
    );
  });

  test("R78: links and controls take their minimum height from the target size", () => {
    for (const selector of ["a", "input, button"]) {
      expect(CSS).toMatch(new RegExp(`^${selector} \\{[^}]*min-height: var\\(--target\\)`, "m"));
    }
    expect(CSS).toContain("--target: 44px;");
  });

  test("R79: the mark is served as SVG from this origin, linked as the icon and in the header link to the overview", async () => {
    const mark = await get("/assets/mark.svg");
    expect(mark.response.status).toBe(200);
    expect(mark.response.headers.get("content-type")).toMatch(/^image\/svg\+xml/);
    expect(mark.body).toContain('fill-rule="evenodd"');
    expect(mark.body).not.toMatch(/style=|<style/);
    seedTraffic(fx.store, {
      sites: SITES,
      from: new Date("2023-12-01T00:00:00Z"),
      to: fx.clock.now(),
    });
    for (const path of ["/", "/site/example.com", "/status", "/nothing-here"]) {
      const { body } = await get(path);
      expect(body).toContain('<link rel="icon" href="/assets/mark.svg" type="image/svg+xml">');
      const header = /<header[^>]*>([\s\S]*?)<\/header>/.exec(body)?.[1] ?? "";
      expect(header).toMatch(
        /^\s*<a class="brand" href="\/"><svg class="mark" [^>]*>.*?<\/svg><span class="brand-name">Vigia<\/span><\/a>/s,
      );
      expect(header).toContain('fill="currentColor"');
      // The status page and the rest hold the link alone; the overview and a site page add the range (R152).
      // The theme button is two more links, only one of which is shown (R178).
      if (path !== "/" && !path.startsWith("/site/")) {
        expect(header.match(/<a /g)?.length).toBe(3);
      }
      // The UTC note sits in the footer of every page, and the link to the status page in every footer but its own.
      const footer = /<footer>([\s\S]*?)<\/footer>/.exec(body)?.[1] ?? "";
      if (path === "/status") expect(footer).not.toContain('href="/status"');
      else expect(footer).toContain('<a href="/status">Collection status</a>');
      expect(footer).toContain(UTC_NOTE);
      expect(body).not.toMatch(/ style=|<style/);
    }
  });

  test("R176: the page icon and the header draw the tower-and-beams mark from the own origin", async () => {
    const paths = [
      "M9 22L10.3 11.2h3.4L15 22zM9.75 15.6h4.5l.26 2.2H9.49z",
      "M10.3 10.4V7.4h3.4v3zM9.5 7.4L12 4.3l2.5 3.1z",
      "M14.3 8.6L22.5 5.9v5.4zM9.7 8.6L1.5 5.9v5.4z",
      "M6 22h12",
    ];
    const file = await get("/assets/mark.svg");
    expect(file.response.status).toBe(200);
    expect(file.body).toContain('viewBox="0 0 24 24"');
    expect(file.body.match(/<path /g)?.length).toBe(4);
    for (const d of paths) expect(file.body).toContain(` d="${d}"`);
    expect(file.body).toContain(`fill="${LIGHT.accent}"`);
    expect(file.body).toContain(
      `stroke="${LIGHT.accent}" stroke-width="1.6" stroke-linecap="round"`,
    );
    expect(file.body).toContain('opacity="0.5"');
    expect(file.body).toContain('fill-rule="evenodd"');
    const { body } = await get("/");
    // The icon link is a path on the dashboard's own origin.
    const href = /<link rel="icon" href="([^"]*)"/.exec(body)?.[1] ?? "";
    expect(href).toBe("/assets/mark.svg");
    expect(href.startsWith("/") && !href.startsWith("//")).toBe(true);
    const header = /<a class="brand"[^>]*>([\s\S]*?)<\/a>/.exec(body)?.[1] ?? "";
    expect(header).toContain('viewBox="0 0 24 24"');
    expect(header.match(/<path /g)?.length).toBe(4);
    for (const d of paths) expect(header).toContain(` d="${d}"`);
    expect(header).toContain('opacity="0.5"');
    expect(header).toContain('stroke-width="1.6" stroke-linecap="round"');
    // The inline mark takes the accent token through the style sheet and holds no colour of its own.
    expect(header).toContain('fill="currentColor"');
    expect(header).toContain('stroke="currentColor"');
    expect(header).not.toContain(LIGHT.accent);
    expect(CSS).toMatch(/^\.mark \{ color: var\(--accent\); \}$/m);
  });

  test("R80: the look parameter changes nothing and the candidate style sheets answer 404", async () => {
    seedTraffic(fx.store, {
      sites: SITES,
      from: new Date("2023-12-01T00:00:00Z"),
      to: fx.clock.now(),
    });
    for (const path of ["/", "/site/example.com?range=7d", "/status"]) {
      const plain = await get(path);
      const joined = path.includes("?") ? "&" : "?";
      for (const look of ["a", "b", "c", "x"]) {
        const asked = await get(`${path}${joined}look=${look}`);
        expect(asked.response.status).toBe(plain.response.status);
        expect(asked.body).toBe(plain.body);
      }
      expect(plain.body).not.toMatch(/look[=-]/i);
    }
    for (const id of ["a", "b", "c"]) {
      expect((await get(`/assets/look-${id}.css`)).response.status).toBe(404);
    }
  });

  test("R81: the style sheet references no font file", () => {
    expect(CSS).not.toMatch(/@font-face|url\(|@import|\.woff|\.ttf|\.otf/);
    expect(CSS).toContain("--font: system-ui");
  });
});

/** The rule blocks of the style sheet whose text starts with `head`, up to their closing brace. */
function blocks(css: string, head: string): string {
  const found: string[] = [];
  let at = css.indexOf(head);
  while (at >= 0) {
    found.push(css.slice(at, css.indexOf("}", at)));
    at = css.indexOf(head, at + 1);
  }
  return found.join("\n");
}

describe("the token style sheet", () => {
  const sources = [...new Bun.Glob("*.ts").scanSync(import.meta.dir)]
    .filter((name) => !name.endsWith(".test.ts") && name !== "tokens.ts")
    .sort();

  test("R142: no colour literal outside the token table", () => {
    expect(sources).toContain("assets.ts");
    const named =
      /\b(?:red|green|blue|black|white|gray|grey|orange|yellow|purple|pink|brown|silver|gold|navy|teal|aqua|maroon|olive|lime|fuchsia|cyan|magenta|crimson|coral|tomato|salmon)\b/i;
    for (const name of sources) {
      const code = readFileSync(join(import.meta.dir, name), "utf8");
      expect(code, name).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
      expect(code, name).not.toMatch(/\b(?:rgb|hsl|hwb|lab|lch|oklab|oklch)a?\(/);
      for (const m of code.matchAll(
        /(?:color|background|fill|stroke|border[a-z-]*|outline)(?:=|:\s*)["']?([^;"'}]*)/g,
      )) {
        expect(m[1] ?? "", name).not.toMatch(named);
      }
    }
    // The values are written in tokens.ts alone, once per scheme; the mark file reads the table.
    const table = readFileSync(join(import.meta.dir, "tokens.ts"), "utf8");
    expect(table.match(/#[0-9a-f]{6}/g)?.length).toBe(TOKENS.length * 2);
    expect(MARK).toContain(`fill="${LIGHT.accent}"`);
    // Every property the style sheet reads is a token or one of three layout values.
    for (const m of CSS.matchAll(/var\(--([a-z0-9]+)\)/g)) {
      expect([...TOKENS, "font", "gutter", "target", "edge", "pad"]).toContain(m[1] ?? "");
    }
  });

  test("R143: the dark block holds a value for every token", () => {
    const { light, dark } = tokenBlocks(CSS);
    expect(Object.keys(declared(light)).sort()).toEqual([...TOKENS].sort());
    expect(Object.keys(declared(dark)).sort()).toEqual([...TOKENS].sort());
    expect(declared(light)).toEqual(LIGHT);
    expect(declared(dark)).toEqual(DARK);
    // Dark follows the system until a pick (R177): the token query holds the values; the other query only chooses which theme button shows.
    expect(dark).toContain(":root:not(.light) {");
    expect(CSS.match(/prefers-color-scheme: dark/g)?.length).toBe(2);
  });

  test("R144: the style sheet uses only the six sizes and two weights", () => {
    const sizes = { axis: 12, meta: 13, body: 14, title: 16, figure: 20, key: 24 };
    const found = new Set<string>();
    for (const m of CSS.matchAll(/font-size: ([^;}]+)/g)) {
      expect(m[1]).toMatch(/^var\(--text-(axis|meta|body|title|figure|key)\)$/);
      found.add(/--text-(\w+)/.exec(m[1] ?? "")?.[1] ?? "");
    }
    for (const m of CSS.matchAll(
      /font: var\(--weight-(regular|strong)\) var\(--text-(\w+)\)\/[\d.]+/g,
    )) {
      found.add(m[2] ?? "");
    }
    expect([...found].sort()).toEqual(Object.keys(sizes).sort());
    for (const [name, px] of Object.entries(sizes))
      expect(CSS).toContain(`--text-${name}: ${px}px;`);
    expect(CSS).toContain("--weight-regular: 400;");
    expect(CSS).toContain("--weight-strong: 600;");
    for (const m of CSS.matchAll(/font-weight: ([^;}]+)/g)) {
      expect(["var(--weight-regular)", "var(--weight-strong)"]).toContain(m[1] ?? "");
    }
    expect(CSS).not.toMatch(/\d(?:rem|em)\b/);
    // A browser draws strong and b at 700 unless the sheet says otherwise.
    expect(CSS).toMatch(/^strong, b \{ font-weight: var\(--weight-strong\); \}$/m);
  });

  test("R145: cards and controls use the two radii; one shadow", () => {
    // 2px (the mark token) is a legend swatch, 50% a round dot, and a tab rounds its top corners only.
    // The soft share bar behind a list row and a cell of the hours grid take the inner and mark tokens.
    expect(CSS).toContain("--radius-card: 14px;");
    expect(CSS).toContain("--radius-control: 10px;");
    expect(CSS).toContain("--radius-inner: 8px;");
    expect(CSS).toContain("--radius-mark: 2px;");
    const radii = [
      "var(--radius-card)",
      "var(--radius-control)",
      "var(--radius-inner)",
      "var(--radius-inner) var(--radius-inner) 0 0",
      "var(--radius-mark)",
      "50%",
      "0",
    ];
    for (const m of CSS.matchAll(/border-radius: ([^;}]+)/g)) expect(radii).toContain(m[1] ?? "");
    for (const head of [".card, .tile {", ".banner {"]) {
      expect(blocks(CSS, head), head).toContain("border-radius: var(--radius-card)");
    }
    for (const head of ["a.step {", "input, button {", "select {", ".reading {"]) {
      expect(blocks(CSS, head), head).toContain("border-radius: var(--radius-control)");
    }
    expect(CSS).not.toMatch(/border-radius: 12px/);
    // The one shadow is the selected segment of the presets.
    expect(CSS.match(/box-shadow|drop-shadow|text-shadow/g) ?? []).toEqual(["box-shadow"]);
    expect(blocks(CSS, ".presets a[aria-current] {")).toContain("box-shadow");
  });

  test("R146: motion is short, on transform, opacity or a clip, inside the no-preference query, never looping", () => {
    const start = CSS.indexOf("@media (prefers-reduced-motion: no-preference) {");
    expect(start).toBeGreaterThan(-1);
    const end = CSS.indexOf(String.fromCharCode(10, 125, 10), start);
    const motion = CSS.slice(start, end);
    const outside = CSS.slice(0, start) + CSS.slice(end);
    // No animation, keyframe or scroll behaviour outside the one query.
    expect(outside).not.toMatch(/animation|@keyframes|scroll-behavior|transition-property/);
    expect(motion).not.toMatch(/infinite|animation-iteration-count/);
    // Keyframes touch only opacity, transform and clip-path: nothing that moves the layout.
    const frames = [...motion.matchAll(/@keyframes [\w-]+ \{ (.*?) \}$/gm)].map((m) => m[1] ?? "");
    expect(frames.length).toBeGreaterThan(0);
    for (const frame of frames) {
      for (const m of frame.matchAll(/([a-z-]+): /g))
        expect(["opacity", "transform", "clip-path"]).toContain(m[1] ?? "");
    }
    // Every animation and transition is 120 to 400 ms with ease-out.
    for (const m of CSS.matchAll(/(?:animation|transition): ([^;]*);/g)) {
      const value = m[1] ?? "";
      // Turning motion off is not motion.
      if (value === "none !important" || value === "none") continue;
      for (const part of value.split(/,(?![^(]*\))/)) {
        if (motion.includes(part)) expect(part).toContain("ease-out");
        const time = /\s(\d+)ms/.exec(part);
        expect(Number.parseInt(time?.[1] ?? "0", 10)).toBeGreaterThanOrEqual(120);
        expect(Number.parseInt(time?.[1] ?? "0", 10)).toBeLessThanOrEqual(400);
      }
    }
    // A transition changes only a colour or an opacity, and a hover answers within 120 ms.
    for (const m of CSS.matchAll(/transition: ([^;]*);/g))
      for (const part of (m[1] ?? "").split(",")) {
        const property = part.trim().split(/\s+/)[0] ?? "";
        const time = /\s(\d+)ms/.exec(part);
        if (time !== null) expect(Number.parseInt(time[1] ?? "0", 10)).toBeLessThanOrEqual(120);
        if (property !== "none")
          expect(["background", "background-color", "border-bottom-color", "opacity"]).toContain(
            property,
          );
      }
    expect(CSS).toMatch(
      /@media \(prefers-reduced-motion: reduce\) \{\s*\*, \*::before, \*::after { transition: none !important; }/,
    );
  });

  test("R147: controls meet 36 px and 44 px below 700 px", () => {
    // The target is 44 px by default and 36 px from 700 px wide.
    expect(CSS).toContain("--target: 44px;");
    expect(CSS).toMatch(
      /@media \(min-width: 700px\) \{\s*:root \{ --target: 36px; --card-pad-x: var\(--sp-20\); \}/,
    );
    for (const head of [
      "a {",
      "a.step {",
      "input, button {",
      "select {",
      ".check .check-more a {",
    ]) {
      expect(blocks(CSS, head), head).toMatch(
        /min-height: var\(--target\)|height: var\(--target\)/,
      );
    }
    // The base rule for every link, anchored at the start of a line.
    expect(CSS).toMatch(/^a \{[^}]*min-height: var\(--target\)/m);
    // Nothing after the 700 px query sets the target again.
    expect(CSS.match(/--target:/g)?.length).toBe(2);
  });
});

describe("states on served pages", () => {
  test("R74: a site page holds the state marks of its charts, each with its shape and its word", async () => {
    const from = new Date("2023-12-01T00:00:00Z");
    const to = fx.clock.now();
    seedTraffic(fx.store, { sites: SITES, from, to });
    seedStatuses(fx.store, { site: "example.com", from, to });
    seedWatched(fx.store, { site: "example.com", pattern: "/", from, to });
    const handler = fx.handler({
      watchedPaths: [{ site: "example.com", path: "/", label: "Home" }],
      watchedScopes: ["example.com /"],
    });
    const body =
      (await handler(request("/site/example.com?range=30d&tab=health")).text()) +
      (await handler(request("/site/example.com?range=30d&tab=pages")).text());
    for (const section of [
      // R74 (amended by I6, R165): the Pages tab no longer holds the watched-paths chart, so only the Health chart's legend is read.
      /<section id="errors"[^>]*>[\s\S]*?<\/section>/,
    ]) {
      const markup = section.exec(body)?.[0] ?? "";
      const legend = /<ul class="legend">[\s\S]*?<\/ul>/.exec(markup)?.[0] ?? "";
      expect(legend).not.toBe("");
      if (markup.includes('id="errors"')) {
        // R74 (amended): the Health chart's legend has a square in each class's bar colour, each with its word.
        for (const [cls, word] of [
          ["c2xx", "Successful \\(2xx\\)"],
          ["c3xx", "Redirected \\(3xx\\)"],
          ["c4xx", "Not found and other client errors \\(4xx\\)"],
          ["c5xx", "Server errors \\(5xx\\)"],
        ] as const) {
          expect(legend).toMatch(new RegExp(`<span class="dot sq ${cls}"></span>${word}</li>`));
        }
        continue;
      }
      // Good, warning and bad each carry their shape and a visible word.
      expect(legend).toMatch(
        /<svg class="state good"[^>]*><circle[^>]*\/><\/svg>(OK \(2xx\)|successful)<\/li>/,
      );
      expect(legend).toMatch(
        /<svg class="state bad"[^>]*><circle[^>]*\/><\/svg>(Server error \(5xx\)|failed)<\/li>/,
      );
      if (markup.includes('id="status"')) {
        expect(legend).toMatch(
          /<svg class="state warn"[^>]*><circle[^>]*\/><\/svg>Not found or refused \(4xx\)<\/li>/,
        );
      }
    }
  });
});

describe("touch screens", () => {
  test("R238: every :hover rule sits inside an @media (hover: hover) block", () => {
    const lines = CSS.split("\n");
    const found = lines.filter((line) => line.includes(":hover"));
    expect(found.length).toBeGreaterThan(0);
    let depth = 0;
    let hover = -1;
    for (const line of lines) {
      if (/^@media \(hover: hover\) \{/.test(line) && hover < 0) hover = depth;
      if (line.includes(":hover")) expect(hover).toBeGreaterThanOrEqual(0);
      for (const c of line) depth += c === "{" ? 1 : c === "}" ? -1 : 0;
      if (hover >= 0 && depth <= hover) hover = -1;
    }
    // Rules that decide each other by order keep it.
    expect(CSS.indexOf(".tile:hover {")).toBeLessThan(CSS.indexOf("div.tile:hover {"));
  });
});

describe("one look across cards", () => {
  async function served(): Promise<string> {
    const from = new Date("2023-12-01T00:00:00Z");
    const to = fx.clock.now();
    seedTraffic(fx.store, { sites: SITES, from, to });
    seedStatuses(fx.store, { site: "example.com", from, to });
    seedWatched(fx.store, { site: "example.com", pattern: "/", from, to });
    const handler = fx.handler({
      watchedPaths: [{ site: "example.com", path: "/", label: "Home" }],
      watchedScopes: ["example.com /"],
    });
    let body = "";
    for (const path of [
      "/",
      "/site/example.com?range=30d",
      "/site/example.com?range=30d&tab=pages",
      "/site/example.com?range=30d&tab=health",
    ]) {
      body += await handler(request(path)).text();
    }
    return body;
  }

  test("R243: every card of rows shows its title, the unit inline after it and any context on the right", async () => {
    const body = await served();
    const cards = [
      ...body.matchAll(/<section[^>]*class="card[^"]*"[^>]*>[\s\S]*?<\/section>/g),
    ].map((m) => m[0]);
    expect(cards.length).toBeGreaterThan(5);
    for (const card of cards) {
      // A visible heading: none hidden, none missing.
      expect(card).toMatch(/<h2>/);
      expect(card).not.toContain('<h2 class="visually-hidden">');
      // One part: the title opens the card, in the one head.
      expect(card).toMatch(/^<section[^>]*>\s*<div class="card-head"><h2>/);
    }
    // The overview's two lists read alike: a title, then the unit inline, not as a sentence on the right.
    expect(body).toContain('<div class="card-head"><h2>Sites</h2></div>');
    // A unit after any card title is muted and light, on every page.
    expect(CSS).toContain(
      ".unit { color: var(--muted); font-size: var(--text-meta); font-weight: var(--weight-regular); }",
    );
    expect(body).toContain(
      '<h2>Pages that changed most <span class="unit">page views</span></h2><p class="aside">against the period before</p>',
    );
  });

  test("R244: every figure in a row of a table is set the same way, a row's figure at 14/600", async () => {
    const body = await served();
    const rows = [...body.matchAll(/<li class="hl-row hl-wrow">([\s\S]*?)<\/li>/g)].map(
      (m) => m[1] ?? "",
    );
    expect(rows.length).toBeGreaterThan(0);
    for (const row of rows) {
      const figures = [...row.matchAll(/<span( class="[^"]*")?>[\d,]+<\/span>/g)].map(
        (m) => m[1] ?? "",
      );
      expect(figures).toHaveLength(4);
      expect(new Set(figures)).toEqual(new Set([' class="hl-num"']));
    }
    expect(CSS).toContain(
      ":is(.site-row, .change-row, .top-row, .page-row, .hl-row) :is(.c-visits, .c-views, .hl-num) { font-weight: var(--weight-strong); text-align: right; }",
    );
  });

  test("R245: a column head is one line that sizes its column: words from 700 px, one short word below", async () => {
    const body = await served();
    const head = /<li class="hl-row hl-wrow hl-cap col-head">[\s\S]*?<\/li>/.exec(body)?.[0] ?? "";
    for (const [long, short] of [
      ["Successful", "OK"],
      ["Redirected", "Moved"],
      ["Failed", "Failed"],
      ["Server errors", "Errors"],
    ]) {
      expect(head).toContain(
        `<span class="hl-long">${long}</span><span class="hl-short" aria-hidden="true">${short}</span>`,
      );
    }
    // No head wraps or is cut: nothing narrows it below its words.
    expect(CSS).not.toContain("contain: inline-size");
    expect(CSS).toContain(".hl-cap > span { white-space: nowrap; }");
    const phone = CSS.indexOf(
      "@media (width < 700px) {",
      CSS.indexOf(".hl-cap .hl-short { display: none; }"),
    );
    const block = CSS.slice(phone, CSS.indexOf("\n}\n", phone));
    expect(block).toContain(".hl-cap .hl-short { display: inline; }");
    expect(block).toContain(".hl-cap .hl-long { position: absolute;");
  });
});
