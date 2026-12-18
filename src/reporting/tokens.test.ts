import { describe, expect, test } from "bun:test";
import { CSS } from "./assets";
import { BAND, BAND_DARK, BAND_GROUND, DARK, LIGHT, TOKEN_NAMES, type TokenName } from "./tokens";

/**
 * The token table of the look doc (Layout), written out here on its own so a slip in tokens.ts
 * shows: name, light, dark, in the band. A dash is a cell the table leaves empty. "white at n%" is
 * written as the colour it names.
 */
const TABLE = `
bg       f4f5f7 0c0e11 -
card     ffffff 15181d white6
line     dfe3e8 272c34 white14
row      e6e9ed 20252b -
text     141920 e9ecf0 f1f4f8
muted    586171 97a0ad a8b4c3
accent   c26a00 f2b33d f2b33d
share    dde3ea 242c36 -
pos      157a4c 4fc78e 62d49d
neg      bd2f2a f4747c ff969b
warn     b04a00 ff8f45 ff9a55
warnbg   fdf0e5 291a10 432d1b
badbg    fcebea 2c1716 4a1f29
seg      e6e9ee 1d2127 white8
previous -      -      9fb0c5`;

/**
 * The tokens beside the table: from the Horizon frames (ctl, segon, hover, warnline, every band
 * value, and float, the solid dark ground of the share menu and the toast in both themes), or kept
 * as they were until the charts move into the band (bar, barread, previous).
 */
const BESIDE = `
previous 8c94a1 6c7584 -
ctl      c3c9d2 3c444f white26
segon    ffffff 323943 white19
hover    eaedf2 191d22 white8
warnline eec49f 5c3a20 92592c
bar      cc7d22 a8781f d9951f
barread  854e0b f2b33d ffe7b5
float    1b222c 1b222c -`;

type Scheme = Partial<Record<TokenName, string>>;

function cell(value: string): string | undefined {
  if (value === "-") return undefined;
  const white = /^white(\d+)$/.exec(value);
  return white ? `rgb(255 255 255 / ${white[1]}%)` : `#${value}`;
}

function table(): { light: Scheme; dark: Scheme; band: Scheme } {
  const out = { light: {} as Scheme, dark: {} as Scheme, band: {} as Scheme };
  for (const line of `${TABLE}\n${BESIDE}`.trim().split(/\n+/)) {
    const [name, light, dark, band] = line.split(/\s+/) as [TokenName, string, string, string];
    for (const [scheme, value] of [
      [out.light, light],
      [out.dark, dark],
      [out.band, band],
    ] as const) {
      const v = cell(value);
      if (v !== undefined) scheme[name] = v;
    }
  }
  return out;
}

const WANT = table();
/** The band's foot in each theme, and the dark band's muted, from the text under the table. */
const BAND_FOOT = { light: "#1c2f47", dark: "#1e3855" };
const BAND_DARK_MUTED = "#b3bfcd";

/** The declarations of the first rule whose prelude is exactly `selector`. */
function block(css: string, selector: string): Record<string, string> {
  const head = `${selector} {\n`;
  const start = css.startsWith(head) ? 0 : css.indexOf(`\n${head}`) + 1;
  expect(start, selector).toBeGreaterThanOrEqual(css.startsWith(head) ? 0 : 1);
  const body = css.slice(start + selector.length + 3, css.indexOf("}", start));
  const found: Record<string, string> = {};
  for (const m of body.matchAll(/--([a-z0-9-]+): ([^;]+);/g)) found[m[1] ?? ""] = m[2] ?? "";
  return found;
}

function colours(declared: Record<string, string>): Scheme {
  return Object.fromEntries(
    Object.entries(declared).filter(([name]) => (TOKEN_NAMES as readonly string[]).includes(name)),
  );
}

/** The end of the token section: the font faces close it and the rules follow. */
const TOKENS_END = CSS.indexOf("*, *::before");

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

describe("the token block", () => {
  test("R377: tokens.ts holds the table, light and dark, and the band's own values", () => {
    expect(LIGHT).toEqual(WANT.light as Record<TokenName, string>);
    expect(DARK).toEqual(WANT.dark as Record<TokenName, string>);
    expect(BAND).toEqual(WANT.band);
    expect(BAND_DARK).toEqual({ muted: BAND_DARK_MUTED });
    expect(BAND_GROUND.light.at(-1)?.colour).toBe(BAND_FOOT.light);
    expect(BAND_GROUND.dark.at(-1)?.colour).toBe(BAND_FOOT.dark);
    expect(BAND_GROUND).toEqual({
      light: [{ colour: "#111924" }, { colour: "#1c2f47" }],
      dark: [{ colour: "#0c0e11" }, { colour: "#101b28", at: "40%" }, { colour: "#1e3855" }],
    });
  });

  test("R377: every token resolves to its table value in light, dark and a picked theme, inside and outside the band", () => {
    const light = colours(block(CSS, ":root"));
    const dark = colours(block(CSS, "  :root:not(.light)"));
    const picked = colours(block(CSS, ":root.dark"));
    expect(light).toEqual(WANT.light);
    expect(dark).toEqual(WANT.dark);
    expect(picked).toEqual(WANT.dark);
    // The band: its own values over the theme's, and in the dark theme its lighter muted.
    const band = block(CSS, ".band:not(rect)");
    const bandDark = block(CSS, "  :root:not(.light) .band:not(rect)");
    const bandPicked = block(CSS, ":root.dark .band:not(rect)");
    // In the band `bg` is the gradient.
    const ground = {
      light: "linear-gradient(#111924, #1c2f47)",
      dark: "linear-gradient(#0c0e11, #101b28 40%, #1e3855)",
    };
    expect(colours(band)).toEqual({ ...WANT.band, bg: ground.light });
    expect(colours(bandDark)).toEqual({ bg: ground.dark, muted: BAND_DARK_MUTED });
    expect(colours(bandPicked)).toEqual({ bg: ground.dark, muted: BAND_DARK_MUTED });
    // The band is dark in both themes; a light pick in a dark browser keeps the light band's values.
    expect(CSS).toMatch(/\.band:not\(rect\) \{\n {2}color-scheme: dark;/);
    expect(CSS).not.toMatch(/:root\.light \.band/);
  });

  test("R377: no token that nothing uses, and no colour written outside the token block", () => {
    const rules = CSS.slice(TOKENS_END);
    for (const name of TOKEN_NAMES) expect(rules, name).toContain(`var(--${name})`);
    for (const m of CSS.slice(0, TOKENS_END).matchAll(/^\s*--([a-z0-9-]+):/gm)) {
      const name = m[1] ?? "";
      if (name === "bg" || (TOKEN_NAMES as readonly string[]).includes(name)) continue;
      expect(CSS, name).toMatch(new RegExp(`var\\(--${name}\\)`));
    }
    expect(rules).not.toMatch(/#[0-9a-fA-F]{3,8}\b|\b(rgb|hsl|hwb|lab|lch|oklab|oklch)a?\(/);
    for (const m of rules.matchAll(
      /(?:color|background|fill|stroke|border[a-z-]*|outline|box-shadow): ([^;}]*)/g,
    )) {
      expect(m[1]).not.toMatch(/\b(red|green|blue|black|white|gray|grey|orange|yellow)\b/);
    }
    // A tint is a mix of tokens, or of one token with transparent.
    const mixes = [...rules.matchAll(/color-mix\(([^;]*?\))\s*[;}]/g)];
    expect(mixes.length).toBeGreaterThan(0);
    for (const m of mixes) {
      const args = m[1] ?? "";
      expect(args).toMatch(/^in srgb, /);
      for (const name of args.matchAll(/var\(--([a-z0-9]+)\)/g)) {
        expect(TOKEN_NAMES).toContain((name[1] ?? "") as TokenName);
      }
    }
    // Dark follows the browser or the pick: no attribute that forces a theme.
    expect(CSS).not.toMatch(/data-theme|\[data-/);
  });

  test("R377: type sizes come from the list, corners from 5 to 8 px but the mark's, durations from tokens", () => {
    const root = block(CSS, ":root");
    const SIZES = [12, 13, 14, 15, 16, 21, 24, 30, 42, 46, 56, 64];
    const sizes = Object.entries(root).filter(([name]) => name.startsWith("text-"));
    expect(sizes.length).toBeGreaterThan(0);
    for (const [name, value] of sizes) {
      expect(SIZES, name).toContain(Number.parseFloat(value));
      expect(value).toMatch(/^\d+px$/);
    }
    expect(root["radius-card"]).toBe("8px");
    expect(root["radius-control"]).toBe("6px");
    expect(root["radius-inner"]).toBe("5px");
    expect(root["radius-mark"]).toBe("2px");
    expect(root["dur-grow"]).toBe("220ms");
    expect(CSS.slice(TOKENS_END)).not.toMatch(/(?<![\w.-])\d+m?s\b/);
  });
});

describe("contrast", () => {
  test("R75, R378: text outside the band reaches 4.5:1 on the page, the card and its tinted rows; a bar 3:1", () => {
    for (const t of [LIGHT, DARK]) {
      for (const text of ["text", "muted", "pos", "neg", "warn"] as const) {
        for (const ground of ["bg", "card"] as const) {
          expect(contrast(t[text], t[ground]), `${text} on ${ground}`).toBeGreaterThanOrEqual(4.5);
        }
      }
      for (const text of ["text", "muted", "warn"] as const)
        expect(contrast(t[text], t.warnbg)).toBeGreaterThanOrEqual(4.5);
      for (const text of ["text", "muted", "neg"] as const)
        expect(contrast(t[text], t.badbg)).toBeGreaterThanOrEqual(4.5);
      for (const mark of ["accent", "bar", "barread", "previous"] as const)
        expect(contrast(t[mark], t.card), mark).toBeGreaterThanOrEqual(3);
    }
  });

  test("R378: text in the band reaches 4.5:1 against the lightest part of its gradient, a bar, line or mark 3:1", () => {
    for (const [theme, stops, muted] of [
      ["light", BAND_GROUND.light, BAND.muted],
      ["dark", BAND_GROUND.dark, BAND_DARK.muted],
    ] as const) {
      const lightest = stops
        .map((s) => s.colour)
        .reduce((a, b) => (luminance(b) > luminance(a) ? b : a));
      expect(lightest).toBe(BAND_FOOT[theme]);
      const values = { ...BAND, muted } as Record<TokenName, string>;
      for (const text of ["text", "muted", "accent", "pos", "neg", "warn"] as const) {
        expect(contrast(values[text], lightest), `${theme} ${text}`).toBeGreaterThanOrEqual(4.5);
      }
      for (const text of ["text", "muted", "warn"] as const)
        expect(contrast(values[text], values.warnbg)).toBeGreaterThanOrEqual(4.5);
      for (const text of ["text", "muted", "neg"] as const)
        expect(contrast(values[text], values.badbg)).toBeGreaterThanOrEqual(4.5);
      for (const mark of ["bar", "barread", "previous", "accent"] as const) {
        expect(contrast(values[mark], lightest), `${theme} ${mark}`).toBeGreaterThanOrEqual(3);
      }
    }
  });
});
