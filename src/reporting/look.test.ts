import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { previewPort } from "../preview";
import { CSS } from "./assets";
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

type Token =
  | "bg"
  | "card"
  | "line"
  | "line2"
  | "text"
  | "muted"
  | "accent"
  | "good"
  | "warn"
  | "bad"
  | "neutral";

/** The closed list of docs/design.md. */
const LIGHT: Record<Token, string> = {
  bg: "#f5f6f8",
  card: "#ffffff",
  line: "#e1e4e9",
  line2: "#c6ccd5",
  text: "#141920",
  muted: "#5b6473",
  accent: "#c26a00",
  good: "#157a4c",
  warn: "#a35a00",
  bad: "#bf2f2a",
  neutral: "#8c94a1",
};
const DARK: Record<Token, string> = {
  bg: "#0e1116",
  card: "#151a21",
  line: "#252c36",
  line2: "#3b4452",
  text: "#e8ebf0",
  muted: "#8f98a7",
  accent: "#f2b33d",
  good: "#4cc38a",
  warn: "#f0a53e",
  bad: "#f26b63",
  neutral: "#6c7584",
};
const TOKENS = Object.keys(LIGHT) as Token[];

/** The two token blocks: the light values at the top, the dark values in the colour-scheme query. */
function tokenBlocks(css: string): { light: string; dark: string } {
  const start = css.indexOf("@media (prefers-color-scheme: dark)");
  const rootEnd = css.indexOf("}", css.indexOf(":root"));
  return { light: css.slice(0, rootEnd), dark: css.slice(start, css.indexOf("\n}\n", start)) };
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
      expect(["hover", "font", "gutter"]).toContain(name);
      if (name === "hover") expect(value).toBe("color-mix(in srgb, var(--text) 6%, transparent)");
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
  const darkEnd = css.indexOf("\n}\n", start) + 3;
  return css.slice(css.indexOf("}", css.indexOf(":root")) + 1, start) + css.slice(darkEnd);
}

describe("the look", () => {
  test("R73: the style sheet uses only the colours of the closed list, in light and dark", () => {
    const { light, dark } = tokenBlocks(CSS);
    expect(declared(light)).toEqual(LIGHT);
    expect(declared(dark)).toEqual(DARK);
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
    const shapes = { good: "<circle", warn: "<path", bad: "<rect" } as const;
    for (const state of ["good", "warn", "bad"] as const) {
      const visible = renderStateMark(state, "word").toString();
      expect(visible).toContain(`class="state ${state}"`);
      expect(visible).toContain(shapes[state]);
      expect(visible).toContain('viewBox="0 0 10 10"');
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
    expect(legend).toContain("<path");
    expect(legend).toContain("<rect");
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
      for (const text of ["text", "muted"] as const) {
        for (const ground of ["bg", "card"] as const) {
          expect(contrast(tokens[text], tokens[ground])).toBeGreaterThanOrEqual(4.5);
        }
      }
    }
    // Only text and muted are text colours: the accent and the state colours carry no words.
    for (const rule of CSS.split("\n")) {
      for (const m of rule.matchAll(/(?<![-a-z])color: var\(--([a-z0-9]+)\)/g)) {
        if (m[1] === "accent") expect(rule.startsWith(".mark {")).toBe(true);
        else expect(["text", "muted"]).toContain(m[1] ?? "");
      }
    }
    expect(CSS).toContain(".mark { color: var(--accent); }");
  });

  test("R77: no animation, no transition above 120 ms, and none under reduced motion", () => {
    expect(CSS).not.toMatch(/animation|@keyframes|scroll-behavior/);
    const durations = [...CSS.matchAll(/transition: ([^;]*);/g)].flatMap((m) =>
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

  test("R78: links and controls have a minimum height of 44 px", () => {
    for (const selector of ["a", "input, button"]) {
      expect(CSS).toMatch(new RegExp(`^${selector} \\{[^}]*min-height: 44px`, "m"));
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
      const header = /<header>([\s\S]*?)<\/header>/.exec(body)?.[1] ?? "";
      expect(header).toMatch(/^\s*<a href="\/"><svg class="mark" [^>]*>.*<\/svg>Vigia<\/a>\s*$/s);
      expect(header).toContain('fill="currentColor"');
      expect(header.match(/<a /g)?.length).toBe(1);
      // The link to the status page and the UTC note sit in the footer of every page.
      const footer = /<footer>([\s\S]*?)<\/footer>/.exec(body)?.[1] ?? "";
      expect(footer).toContain('<a href="/status">Status</a>');
      expect(footer).toContain(UTC_NOTE);
      expect(body).not.toMatch(/ style=|<style/);
    }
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
      /<section id="status">[\s\S]*?<\/section>/,
      /<section id="watched">[\s\S]*?<\/section>/,
    ]) {
      const markup = section.exec(body)?.[0] ?? "";
      const legend = /<ul class="legend">[\s\S]*?<\/ul>/.exec(markup)?.[0] ?? "";
      expect(legend).not.toBe("");
      // Good, warning and bad each carry their shape and a visible word.
      expect(legend).toMatch(
        /<svg class="state good"[^>]*><circle[^>]*\/><\/svg>(2xx|successful)<\/li>/,
      );
      expect(legend).toMatch(/<svg class="state bad"[^>]*><rect[^>]*\/><\/svg>(5xx|failed)<\/li>/);
      if (markup.includes('id="status"')) {
        expect(legend).toMatch(/<svg class="state warn"[^>]*><path[^>]*\/><\/svg>4xx<\/li>/);
      }
    }
  });
});

describe("the preview script", () => {
  test("R80: the preview port is the one asked for when it is a port, and 4173 otherwise", () => {
    expect(previewPort(undefined)).toBe(4173);
    expect(previewPort("8080")).toBe(8080);
    for (const bad of ["", "0", "65536", "-1", "80.5", "abc"]) expect(previewPort(bad)).toBe(4173);
  });
});
