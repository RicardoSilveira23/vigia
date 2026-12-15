import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { CSS, MARK, MARK_RING } from "./assets";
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
  "barread",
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
barread 854e0b f2b33d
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

  test("R74: each state mark carries a shape of its own and its word, so no state is told by colour alone", () => {
    const shapes = { good: "<circle", warn: '<path d="M4 .2 7.9 7.6H.1z"', bad: "<rect" } as const;
    const drawn = (["good", "warn", "bad"] as const).map((s) =>
      renderStateMark(s, "")
        .toString()
        .replace(/class="state [a-z]+"/, ""),
    );
    expect(new Set(drawn).size).toBe(3);
    for (const state of ["good", "warn", "bad"] as const) {
      const visible = renderStateMark(state, "word").toString();
      expect(visible).toContain(`class="state ${state}"`);
      expect(visible).toContain(shapes[state]);
      expect(visible).toContain('viewBox="0 0 8 8"');
      expect(visible.endsWith("</svg>word")).toBe(true);
      const hidden = renderStateMark(state, "word", false).toString();
      expect(hidden).toContain('<span class="visually-hidden">word</span>');
    }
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

  test("R176: the page icon and the header draw the porthole mark from the own origin", async () => {
    const ring = MARK_RING;
    const line = "M6.6 15.6l3-2.9 2.5 1.5 5-5.4";
    // The ring is an even-odd fill: two circles and four rivet holes, each drawn as two arcs.
    expect(ring.match(/M/g)?.length).toBe(6);
    expect(ring).toContain("M1.6 12a10.4 10.4 ");
    expect(ring).toContain("M4.2 12a7.8 7.8 ");
    for (const at of ["4.72 5.57", "17.58 5.57", "4.72 18.43", "17.58 18.43"]) {
      expect(ring).toContain(`M${at}a.85 .85 `);
    }
    const file = await get("/assets/mark.svg");
    expect(file.response.status).toBe(200);
    expect(file.body).toContain('viewBox="0 0 24 24"');
    expect(file.body.match(/<path /g)?.length).toBe(2);
    expect(file.body).toContain(`<path fill="${LIGHT.accent}" fill-rule="evenodd" d="${ring}"/>`);
    // A file cannot follow the theme: the line is in the light accent too, to read on any tab bar.
    expect(file.body).toContain(
      `stroke="${LIGHT.accent}" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" d="${line}"`,
    );
    const { body } = await get("/");
    // The icon link is a path on the dashboard's own origin.
    const href = /<link rel="icon" href="([^"]*)"/.exec(body)?.[1] ?? "";
    expect(href).toBe("/assets/mark.svg");
    expect(href.startsWith("/") && !href.startsWith("//")).toBe(true);
    const header = /<a class="brand"[^>]*>([\s\S]*?)<\/a>/.exec(body)?.[1] ?? "";
    expect(header).toContain('viewBox="0 0 24 24"');
    expect(header.match(/<path /g)?.length).toBe(2);
    expect(header).toContain(`<path fill="currentColor" fill-rule="evenodd" d="${ring}"/>`);
    expect(header).toContain(
      `<path class="mark-line" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" d="${line}"/>`,
    );
    // The inline mark holds no colour of its own; the visual references show it in both themes.
    expect(header).not.toContain(LIGHT.accent);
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
      // R74 (amended by I6, R165, R283): only the Health charts hold a legend; it names each limit with the dashed swatch of its line.
      /<section class="card hl-chart[^"]*">[\s\S]*?<\/section>/,
    ]) {
      const markup = section.exec(body)?.[0] ?? "";
      const legend = /<ul class="legend">[\s\S]*?<\/ul>/.exec(markup)?.[0] ?? "";
      expect(legend).not.toBe("");
      if (markup.includes("hl-chart")) {
        expect(legend).toMatch(/<span class="dot k-lim-warn"><\/span>Warning from [\d.]+%<\/li>/);
        continue;
      }
      // Good, warning and bad each carry their shape and a visible word.
      expect(legend).toMatch(
        /<svg class="state good"[^>]*><circle[^>]*\/><\/svg>(OK \(2xx\)|successful)<\/li>/,
      );
      expect(legend).toMatch(
        /<svg class="state bad"[^>]*><rect[^>]*\/><\/svg>(Server error \(5xx\)|failed)<\/li>/,
      );
      if (markup.includes('id="status"')) {
        expect(legend).toMatch(
          /<svg class="state warn"[^>]*><path[^>]*\/><\/svg>Not found or refused \(4xx\)<\/li>/,
        );
      }
    }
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
    const cards = [...body.matchAll(/<section[^>]*class="card[^"]*"[^>]*>[\s\S]*?<\/section>/g)]
      .map((m) => m[0])
      // R284: the folded list has no title of its own; each row's summary is the title of its section.
      .filter((card) => !card.startsWith('<section class="card hl-folds"'));
    expect(cards.length).toBeGreaterThan(5);
    for (const card of cards) {
      // A visible heading: none hidden, none missing.
      expect(card).toMatch(/<h2>/);
      expect(card).not.toContain('<h2 class="visually-hidden">');
      // One part: the title opens the card, in the one head.
      expect(card).toMatch(/^<section[^>]*>\s*<div class="card-head"><h2>/);
    }
    // The overview's lists read alike: a title, then the unit inline, not as a sentence on the right.
    expect(body).toContain('<div class="card-head"><h2>Sites</h2></div>');
    expect(body).toContain(
      '<h2>Rising <span class="unit">page views</span></h2><p class="aside">against the period before</p>',
    );
    expect(body).toContain(
      '<h2>Falling <span class="unit">page views</span></h2><p class="aside">against the period before</p>',
    );
  });

  test("R244: every figure in a row of a table is set the same way, a row's figure at 14/600", async () => {
    const body = await served();
    const rows = [...body.matchAll(/<li class="hl-row hl-wrow">([\s\S]*?)<\/li>/g)].map(
      (m) => m[1] ?? "",
    );
    expect(rows.length).toBeGreaterThan(0);
    for (const row of rows) {
      const figures = [
        ...row.matchAll(
          /<span class="hl-num"><span class="visually-hidden">[A-Za-z ]+: <\/span><span class="num">[\d,]+<\/span><\/span>/g,
        ),
      ];
      expect(figures).toHaveLength(4);
    }
  });

  test("R245: a column head is one line that sizes its column: words from 700 px, one short word below", async () => {
    const body = await served();
    const head =
      /<li class="hl-row hl-wrow hl-cap col-head" aria-hidden="true">[\s\S]*?<\/li>/.exec(
        body,
      )?.[0] ?? "";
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
  });
});
