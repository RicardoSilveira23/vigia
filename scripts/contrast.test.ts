// The contrast of the tokens themselves, before a screen uses them (R570): every text colour on every
// ground it stands on, in both themes, at both widths, at rest and while a day is read. What a screen
// really draws is read by the sweep of `bun run touch`.
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { blend, contrastRatio, neededContrast, parseColour, type Rgba } from "./a11y";
import { TOKEN_FILE } from "./lint-tokens";

const SOURCE = readFileSync(join(import.meta.dir, "..", TOKEN_FILE), "utf8");
/** The tokens of 2.4: what stands before the block that the screens of 2.3 still use. */
const CURRENT = (SOURCE.split("---------- 2.3 ----------")[0] ?? "").replace(
  /\/\*[\s\S]*?\*\//g,
  "",
);

type Theme = "light" | "dark";
type Look = { theme: Theme; wide: boolean };
const LOOKS: Look[] = [false, true].flatMap((wide) => [
  { theme: "light" as const, wide },
  { theme: "dark" as const, wide },
]);

function declarations(css: string): Map<string, string> {
  return new Map(
    [...css.matchAll(/(--[a-z0-9-]+):\s*([^;]+);/g)].map((m) => [m[1] ?? "", m[2] ?? ""]),
  );
}

const between = (from: string, to: string) => CURRENT.split(from)[1]?.split(to)[0] ?? "";
const BASE = declarations(between(":root {", "\n}"));
const WIDE = new Map([...BASE, ...declarations(between("@media (min-width: 1000px) {", "\n}"))]);

/** The arguments of a function, split at the commas outside brackets. */
function parts(value: string): string[] {
  const found = [""];
  let depth = 0;
  for (const char of value.slice(value.indexOf("(") + 1, value.lastIndexOf(")"))) {
    if (char === "(") depth++;
    if (char === ")") depth--;
    if (char === "," && depth === 0) found.push("");
    else found[found.length - 1] += char;
  }
  return found.map((part) => part.trim());
}

/** A colour as the browser works it out: hex, rgba(), var(), light-dark() and color-mix(in srgb). */
function colour(value: string, look: Look): Rgba {
  if (value.startsWith("--")) {
    const own = (look.wide ? WIDE : BASE).get(value);
    if (own === undefined) throw new Error(`no token ${value}`);
    return colour(own, look);
  }
  if (value.startsWith("var(")) return colour(parts(value)[0] ?? "", look);
  if (value.startsWith("light-dark(")) {
    return colour(parts(value)[look.theme === "light" ? 0 : 1] ?? "", look);
  }
  if (value.startsWith("color-mix(")) {
    const [, first = "", second = ""] = parts(value);
    const share = Number(/ ([\d.]+)%$/.exec(first)?.[1]) / 100;
    const [a, b] = [colour(first.replace(/ [\d.]+%$/, ""), look), colour(second, look)];
    const alpha = a[3] * share + b[3] * (1 - share);
    const mixed = (i: 0 | 1 | 2) =>
      (a[i] * a[3] * share + b[i] * b[3] * (1 - share)) / (alpha || 1);
    return [mixed(0), mixed(1), mixed(2), alpha];
  }
  const hex = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/.exec(value);
  if (hex) {
    const channel = (i: number) => Number.parseInt(hex[i] ?? "", 16);
    return [channel(1), channel(2), channel(3), 1];
  }
  const read = parseColour(value);
  if (read === null) throw new Error(`cannot read ${value}`);
  return read;
}

/** The brightest spot of the panel: its glow begins a tenth of the height above the top edge. */
const GLOW = "color-mix(in srgb, var(--panel-glow) 82.1%, var(--panel))";

/** What the eye sees of the layers, the first one on top; the last one is opaque. */
function ground(layers: readonly string[], look: Look): Rgba {
  return [...layers]
    .reverse()
    .reduce<Rgba>((under, layer) => blend(colour(layer, look), under), [0, 0, 0, 0]);
}

type Pair = { text: string; on: readonly string[]; needs: number };
const TEXT = neededContrast(12, 400);
const LARGE = neededContrast(24, 400);
/** Icons and the focus ring: WCAG 2.2, 1.4.11. */
const MARK = 3;

const pairs = (texts: readonly string[], grounds: readonly string[][], needs = TEXT): Pair[] =>
  texts.flatMap((text) => grounds.map((on) => ({ text, on, needs })));

const PANEL = [["--panel"], [GLOW]];
const over = (layers: readonly string[], under = PANEL) => under.map((u) => [...layers, ...u]);
/** What passes under the floating bar: the sheet, the bars of a list, the panel. */
const UNDER_BAR = [["--sheet"], ["--brass"], ["--panel"]];

const AT_REST: Pair[] = [
  // The panel, its glow, its rows and its controls.
  ...pairs(["--panel-ink", "--panel-ink-2", "--panel-ink-3", "--panel-brass"], PANEL),
  ...pairs(
    ["--panel-ink", "--panel-ink-2", "--panel-up", "--panel-down"],
    [...PANEL, ...over(["--panel-row-hover"]), ...over(["--panel-row-press"])],
  ),
  ...pairs(
    ["--panel-ink", "--panel-ink-2"],
    [...over(["--panel-fill"]), ...over(["--panel-fill-quiet"])],
  ),
  ...pairs(
    ["--panel-ink"],
    [...over(["--panel-fill-on"]), ...over(["--panel-fill-on", "--panel-fill"])],
  ),
  // The sheet, the cards and the dialogs.
  ...pairs(["--ink", "--ink-2", "--brass-ink", "--up", "--down"], [["--sheet"]]),
  ...pairs(["--ink", "--ink-2", "--up", "--down"], [["--press"]]),
  ...pairs(["--ink", "--ink-2"], [["--soft"]]),
  ...pairs(["--ink"], [["--thumb"]]),
  ...pairs(["--on-brass"], [["--brass"]]),
  ...pairs(["--badge-ink"], [["--brass-soft"]]),
  ...pairs(["--down"], [["--down-soft", "--sheet"]]),
  // The page of a wide screen and its side list.
  ...pairs(["--ink", "--ink-2"], [["--page"]]),
  ...pairs(["--ink"], [["--tabs-on", "--page"]]),
  // The floating bar, with the page behind it.
  ...pairs(["--ink-2"], [["--tabs-solid"], ...over(["--tabs"], UNDER_BAR)]),
  ...pairs(["--ink"], [["--tabs-on", "--tabs-solid"], ...over(["--tabs-on", "--tabs"], UNDER_BAR)]),
  // Labels and messages.
  ...pairs(["--tag-ink"], [["--tag"]]),
  ...pairs(["--tag-sheet-ink"], [["--tag-sheet"]]),
  ...pairs(["--message-ink"], [["--message"]]),
  ...pairs(["--message-panel-ink"], [["--message-panel"]]),
  // The letter of a site: at least 18.75 px at 700.
  ...pairs(
    ["--on-site"],
    [...BASE.keys()].filter((name) => /^--site-\d+$/.test(name)).map((name) => [name]),
    neededContrast(18.75, 700),
  ),
];

/** What stepped back stands clear of the glow: the words under the main figure, and the dates. */
const DAY_READ: Pair[] = [
  ...pairs(["--panel-ink-dim"], [["--panel"], ["--panel-fill-quiet", "--panel"]]),
  ...pairs(["--panel-ink-dim"], [[GLOW]], LARGE),
  ...pairs(["--ink-dim"], [["--sheet"], ["--soft"]]),
];

const RINGS: Pair[] = [
  ...pairs(["--focus"], [["--sheet"], ["--soft"], ["--press"], ["--page"], ["--tabs-solid"]], MARK),
  ...pairs(["--panel-focus"], [...PANEL, ...over(["--panel-fill"])], MARK),
];

const ICONS: Pair[] = pairs(["--ink-3"], [["--sheet"], ["--soft"], ["--press"]], MARK);

/** The pairs under their contrast, one line each. */
function short(list: readonly Pair[]): string[] {
  return LOOKS.flatMap((look) =>
    list.flatMap(({ text, on, needs }) => {
      const under = ground(on, look);
      const ratio = contrastRatio(blend(colour(text, look), under), under);
      const where = `${look.theme} ${look.wide ? "wide" : "phone"}`;
      return ratio >= needs
        ? []
        : [`${where}: ${text} on ${on.join(" over ")} ${ratio.toFixed(2)}, needs ${needs}`];
    }),
  );
}

describe("contrast of the tokens", () => {
  test("R570: colours are worked out as the browser does", () => {
    const light: Look = { theme: "light", wide: false };
    expect(colour("--ink", light)).toEqual([23, 23, 26, 1]);
    expect(colour("--panel", { theme: "dark", wide: false })).toEqual([16, 15, 14, 1]);
    expect(colour("--panel", { theme: "dark", wide: true })).toEqual([25, 22, 19, 1]);
    expect(colour("color-mix(in srgb, #000000 25%, #ffffff)", light)).toEqual([
      191.25, 191.25, 191.25, 1,
    ]);
    expect(colour("color-mix(in srgb, #0a141e 50%, transparent)", light)).toEqual([
      10, 20, 30, 0.5,
    ]);
    expect(ground(["rgba(255, 255, 255, 0.5)", "#000000"], light)).toEqual([
      127.5, 127.5, 127.5, 1,
    ]);
  });

  test("R570: every text reaches its contrast on every ground at rest", () => {
    expect(short(AT_REST)).toEqual([]);
  });

  test("R570, R532: what steps back while a day is read keeps its contrast", () => {
    expect(short(DAY_READ)).toEqual([]);
  });

  test("R570: the focus ring reaches 3:1 on every ground", () => {
    expect(short(RINGS)).toEqual([]);
  });

  test("R570: the quiet icons reach 3:1", () => {
    expect(short(ICONS)).toEqual([]);
  });

  test("R570: no text colour is left out of the pairs", () => {
    const checked = new Set([...AT_REST, ...DAY_READ, ...ICONS].map((pair) => pair.text));
    const texts = [...BASE.keys()].filter((name) => /-ink(-|$)/.test(name));
    expect(texts.length).toBeGreaterThan(12);
    expect(texts.filter((name) => !checked.has(name))).toEqual([]);
  });
});
