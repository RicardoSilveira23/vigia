import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { BAND, BAND_DARK, BAND_GROUND, DARK, declarations, gradient, ICON, LIGHT } from "./tokens";

// The static files, served from the same origin: the style sheet that holds the look, the one
// script, the typeface and the icons. The look is recorded in the look doc.

export const CSS_PATH = "/assets/vigia.css";
export const SCRIPT_PATH = "/assets/vigia.js";

/**
 * The mark's two shapes on a 24 px grid (R176): a ring 2.6 wide about a radius of 9.1, drawn as one
 * even-odd fill so that its four rivets are holes through it, and a rising line 2.1 wide.
 */
export const MARK_RING =
  "M1.6 12a10.4 10.4 0 1 0 20.8 0a10.4 10.4 0 1 0-20.8 0zM4.2 12a7.8 7.8 0 1 0 15.6 0a7.8 7.8 0 1 0-15.6 0zM4.72 5.57a.85 .85 0 1 0 1.7 0a.85 .85 0 1 0-1.7 0zM17.58 5.57a.85 .85 0 1 0 1.7 0a.85 .85 0 1 0-1.7 0zM4.72 18.43a.85 .85 0 1 0 1.7 0a.85 .85 0 1 0-1.7 0zM17.58 18.43a.85 .85 0 1 0 1.7 0a.85 .85 0 1 0-1.7 0z";
export const MARK_LINE = "M6.6 15.6l3-2.9 2.5 1.5 5-5.4";

/** The two shapes as markup: `ring` paints the ring, `line` the rising line. */
export function markShapes(ring: string, line: string): string {
  return `<path fill="${ring}" fill-rule="evenodd" d="${MARK_RING}"/><path fill="none" stroke="${line}" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" d="${MARK_LINE}"/>`;
}

/** The icon's line on a 32 px grid, thicker than the header's so it holds at 16 px. */
export const ICON_LINE = "M10.9 19.4l3-2.9 2.6 1.6 4.7-5.1";

/**
 * The page icon and the home screen icon (the look doc, The mark): the mark on a ground of its
 * own, the same in both themes, on a 32 px grid. The ring has no rivets, which are lost at 16 px.
 * `radius` rounds the ground: 7 for the page icon, 0 for the home screen, whose corners the phone
 * cuts. The namespace is what makes the file an image; nothing is fetched from it.
 */
export function iconSvg(radius: number): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><title>Vigia</title><rect width="32" height="32" rx="${radius}" fill="${ICON.ground}"/><circle cx="16" cy="16" r="9.6" fill="none" stroke="${ICON.ring}" stroke-width="3"/><path d="${ICON_LINE}" fill="none" stroke="${ICON.line}" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/></svg>
`;
}

export const ICON_SVG = iconSvg(7);
export const HOME_ICON_SVG = iconSvg(0);

/** The weights of Inter in the repository; text they do not cover falls back to the system font. */
export const FONT_WEIGHTS = [400, 600] as const;

/** The header of the fonts and icons only: their address changes with their bytes, so they never go stale. */
export const IMMUTABLE = "public, max-age=31536000, immutable";

/** A font or icon as served: its kind, which names its content type, and its bytes. */
export type StaticFile = { readonly kind: "woff2" | "png" | "svg"; readonly bytes: Uint8Array };

/** `name` with the first 8 hex digits of the SHA-256 of `bytes` before its extension: `inter-400.1a2b3c4d.woff2`. */
export function hashedName(name: string, bytes: Uint8Array): string {
  const hash = createHash("sha256").update(bytes).digest("hex").slice(0, 8);
  const dot = name.lastIndexOf(".");
  return `${name.slice(0, dot)}.${hash}${name.slice(dot)}`;
}

function staticFile(name: string): Uint8Array {
  return new Uint8Array(readFileSync(new URL(`./static/${name}`, import.meta.url)));
}

/**
 * R376, R370: Inter in its two weights, the page icon and the PNGs drawn from the home screen
 * icon, by their source name. Read once at start; each is served at its hashed address only.
 */
const SOURCES: Readonly<Record<string, StaticFile>> = {
  "inter-400.woff2": { kind: "woff2", bytes: staticFile("inter-400.woff2") },
  "inter-600.woff2": { kind: "woff2", bytes: staticFile("inter-600.woff2") },
  "icon.svg": { kind: "svg", bytes: new TextEncoder().encode(ICON_SVG) },
  "icon-180.png": { kind: "png", bytes: staticFile("icon-180.png") },
  "icon-192.png": { kind: "png", bytes: staticFile("icon-192.png") },
  "icon-512.png": { kind: "png", bytes: staticFile("icon-512.png") },
};

/** The address of each source file, `/assets/` and its hashed name. */
export const ASSET_PATHS: Readonly<Record<string, string>> = Object.fromEntries(
  Object.entries(SOURCES).map(([name, file]) => [name, `/assets/${hashedName(name, file.bytes)}`]),
);

/** The files by address: the only addresses of a font or icon that answer. */
export const STATIC_FILES: ReadonlyMap<string, StaticFile> = new Map(
  Object.entries(SOURCES).map(([name, file]) => [ASSET_PATHS[name] as string, file]),
);

/** The address of one source file. */
export function assetPath(name: string): string {
  const path = ASSET_PATHS[name];
  if (path === undefined) throw new Error(`no file named ${name}`);
  return path;
}

export const ICON_PATH = assetPath("icon.svg");
export const TOUCH_ICON_PATH = assetPath("icon-180.png");
export const FONT_PATHS = FONT_WEIGHTS.map((weight) => assetPath(`inter-${weight}.woff2`));

/** The lists whose rows are subgrid lines of their card: one row rule for all of them. */
const ROWS = ".site-row, .mover-row, .top-row, .page-row, .hl-row";

/** R376: Inter first; a character it lacks, and the text before the files arrive, take the system font. */
const SANS = `Inter, system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif`;

/** The characters of the two Inter files, so text outside them goes to the system font without a request. */
const LATIN =
  "U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+0304, U+0308, U+0329, U+2000-206F, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD";

/** R376: the two weights from this origin; `swap` shows the system font until a file arrives. */
const FONT_FACES = FONT_WEIGHTS.map(
  (weight) =>
    `@font-face { font-family: Inter; font-style: normal; font-weight: ${weight}; font-display: swap; src: url("${assetPath(`inter-${weight}.woff2`)}") format("woff2"); unicode-range: ${LATIN}; }`,
).join("\n");

/** The steps of the hours grid, quiet to busy, in steps of `accent` (the look doc, Pages). */
export const HOURS_STEPS = [
  "var(--row)",
  "color-mix(in srgb, var(--accent) 25%, var(--card))",
  "color-mix(in srgb, var(--accent) 50%, var(--card))",
  "color-mix(in srgb, var(--accent) 75%, var(--card))",
  "var(--accent)",
] as const;

/** The steps of a share bar, largest first: shades of `accent`, the rest in `ctl`. */
export const SHARE_STEPS = [
  "var(--accent)",
  "color-mix(in srgb, var(--accent) 70%, var(--card))",
  "color-mix(in srgb, var(--accent) 45%, var(--card))",
  "color-mix(in srgb, var(--accent) 25%, var(--card))",
  "var(--ctl)",
] as const;

/** One rule per step: `<prefix>1` takes the first. */
function stepRules(prefix: string, steps: readonly string[]): string {
  return steps.map((step, i) => `${prefix}${i + 1} { background: ${step}; }`).join("\n");
}

/** The band's scope: `rect.band` is a chart's no-data column, not the band. */
const BAND_SCOPE = ".band:not(rect)";

/** R105: where the reading goes, in steps of 2 percent of the plot's width: after the bucket in the left half (rounded up), before it in the right half (rounded down), so it never covers the bucket. */
const READ_RULES = [
  ...Array.from({ length: 26 }, (_, i) => i * 2).map(
    (at) =>
      `.after-${at} { left: ${at}%; margin-left: var(--sp-12); max-width: calc(100% - ${at}% - var(--sp-12)); }`,
  ),
  ...Array.from({ length: 26 }, (_, i) => 50 + i * 2).map(
    (at) =>
      `.before-${at} { right: ${100 - at}%; margin-right: var(--sp-12); max-width: calc(${at}% - var(--sp-12)); }`,
  ),
].join("\n");
/** R102: the label of a threshold line sits at a whole percent of the plot's height, by class. */
const AT_RULES = Array.from({ length: 101 }, (_, i) => `.at-${i} { top: ${i}%; }`).join("\n");

/** R273: the midnight label of an hours axis sits at a whole percent of the plot's width, by class. */
const ON_RULES = Array.from(
  { length: 101 },
  (_, i) => `.x-axis.hours > .on-${i} { left: ${i}%; }`,
).join("\n");

export const CSS = `:root {
  color-scheme: light dark;
${declarations(LIGHT, "  ")}
  --font: ${SANS};
  --gutter: var(--sp-16);
  --target: 44px; --target-wide: 36px; --page-max: 1120px;
  /* R246, R377: type, spacing, radius and duration come from these tokens only; R247 makes the check fail on a raw value. */
  --text-axis: 12px; --text-meta: 13px; --text-body: 14px; --text-row: 15px; --text-title: 16px; --text-figure: 21px; --text-key: 24px;
  --weight-regular: 400; --weight-strong: 600;
  --sp-2: 2px; --sp-4: 4px; --sp-6: 6px; --sp-8: 8px; --sp-10: 10px; --sp-12: 12px; --sp-14: 14px; --sp-16: 16px; --sp-20: 20px; --sp-24: 24px; --sp-32: 32px; --sp-40: 40px;
  --card-pad-y: var(--sp-16); --card-pad-x: var(--sp-16); --card-gap: var(--sp-16);
  --radius-card: 8px; --radius-control: 6px; --radius-inner: 5px; --radius-mark: 2px;
  --leading-axis: 16px; --leading-meta: 18px; --leading-line: 20px;
  --tracking-caps: 0.72px; --tracking-key: -0.24px;
  --dur-step: 30ms; --dur-fade: 120ms; --dur-pop: 160ms; --dur-rise: 200ms; --dur-grow: 220ms; --dur-draw: 400ms;
}
/* R177, R179: with no class on the root the system decides; a pick is a class the server wrote. */
@media (prefers-color-scheme: dark) {
  :root:not(.light) {
${declarations(DARK, "    ")}
  }
  :root:not(.light) ${BAND_SCOPE} {
    --bg: ${gradient(BAND_GROUND.dark)};
${declarations(BAND_DARK, "    ")}
  }
}
:root.dark {
  color-scheme: dark;
${declarations(DARK, "  ")}
}
:root.light { color-scheme: light; }
/* The band: dark in both themes, with its own values for the shared tokens (the look doc, Layout). */
${BAND_SCOPE} {
  color-scheme: dark;
  --bg: ${gradient(BAND_GROUND.light)};
${declarations(BAND, "  ")}
  background: var(--bg);
  color: var(--text);
}
:root.dark ${BAND_SCOPE} {
  --bg: ${gradient(BAND_GROUND.dark)};
${declarations(BAND_DARK, "  ")}
}
${FONT_FACES}
@media (min-width: 700px) {
  :root { --target: var(--target-wide); --card-pad-x: var(--sp-20); }
}

*, *::before, *::after { box-sizing: border-box; }
html { -webkit-text-size-adjust: 100%; text-size-adjust: 100%; scrollbar-gutter: stable; }
body { display: flex; flex-direction: column; min-height: 100vh; margin: 0; background: var(--bg); color: var(--text); font: var(--weight-regular) var(--text-body)/1.5 var(--font); font-variant-numeric: tabular-nums lining-nums; overflow-wrap: anywhere; }
a { display: inline-flex; align-items: center; min-height: var(--target); color: var(--text); text-decoration: underline; text-decoration-color: var(--ctl); text-underline-offset: var(--sp-4); transition: background-color var(--dur-fade) ease-out; }
@media (hover: hover) { a:hover { text-decoration-color: var(--text); } }
:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
svg:focus:not(:focus-visible) { outline: none; }
/* The first stop of the keyboard: out of sight until it takes the focus, then over the top left of the page. */
.skip { position: absolute; top: var(--sp-8); left: var(--sp-8); z-index: 10; padding: 0 var(--sp-12); background: var(--card); border: 1px solid var(--ctl); border-radius: var(--radius-control); text-decoration: none; transform: translateY(-200%); }
.skip:focus { transform: none; }
::selection { background: color-mix(in srgb, var(--accent) 30%, transparent); }
h1, h2, h3 { margin: 0; font-weight: var(--weight-strong); line-height: 1.25; }
strong, b { font-weight: var(--weight-strong); }
h1 { font-size: var(--text-figure); }
h2 { font-size: var(--text-title); }
h3 { font-size: var(--text-title); }
em.own { font-style: italic; }

body > header, body > footer { --edge: max(var(--gutter), calc((100% - var(--page-max)) / 2 + var(--gutter))); }
/* The look doc, Layout, Header (R365): the header is the top of the band. Below 700 px it is one 48 px row, the page's title and then the icon buttons; from 700 px the mark and the name, a slash and the site switcher, the range from 1024 px and the icon buttons, with the tabs under it on a site's pages. */
body > header { position: relative; z-index: 3; padding: 0 var(--edge); }
.bar { display: flex; align-items: center; gap: var(--sp-8); min-height: 48px; }
.bar > .sp { flex: 1 1 0; }
a.brand { flex: none; gap: var(--sp-10); font-size: var(--text-figure); font-weight: var(--weight-strong); text-decoration: none; }
a.brand > svg { flex: none; width: 26px; height: 26px; }
.mark { color: var(--accent); }
.mark-line { color: var(--text); }
.slash { color: var(--muted); }
.where { padding-left: var(--sp-8); font-size: var(--text-title); font-weight: var(--weight-strong); }
a.back.title { gap: var(--sp-6); min-width: 0; color: var(--muted); font-size: var(--text-meta); text-decoration: none; }
a.back.title svg { flex: none; }
/* The switcher is a select with no box of its own: the site's name and a caret; the button is for pages without script. On a phone it is the title. */
.switcher { display: flex; align-items: center; gap: var(--sp-8); min-width: 0; margin: 0; }
.pick { position: relative; display: inline-flex; align-items: center; min-width: 0; }
.switcher select { appearance: none; max-width: 100%; min-height: 48px; padding: 0 var(--sp-24) 0 0; background: transparent; color: var(--text); border: 0; border-radius: var(--radius-control); font: var(--weight-strong) var(--text-figure)/1.25 var(--font); field-sizing: content; text-overflow: ellipsis; cursor: pointer; }
.caret { position: absolute; right: var(--sp-4); width: 12px; height: 12px; fill: none; stroke: var(--muted); stroke-width: 1.8; stroke-linecap: round; pointer-events: none; }
.switcher button { font-size: var(--text-meta); }
/* The icon buttons: share, then theme, the same at every width; 44 px on a phone, 40 px from 700 px. */
.tools { display: flex; flex: none; align-items: center; gap: var(--sp-2); margin-right: calc(-1 * var(--sp-10)); }
.ib { display: grid; place-items: center; flex: none; width: 44px; height: 44px; min-height: 0; padding: 0; color: var(--muted); background: none; border: 0; border-radius: var(--radius-control); text-decoration: none; cursor: pointer; }
@media (hover: hover) { a.ib[href]:hover, summary.ib:hover { background: var(--hover); color: var(--text); } }
/* R178: both theme links are served; the one that switches away from the page's theme is shown, by the class on the root or, with none, by the system. */
a.theme.to-light { display: none; }
@media (prefers-color-scheme: dark) {
  :root:not(.light) a.theme.to-dark { display: none; }
  :root:not(.light) a.theme.to-light { display: grid; }
}
:root.dark a.theme.to-dark { display: none; }
:root.dark a.theme.to-light { display: grid; }
/* R366: a menu is a disclosure, so it opens without script; the script closes it on a tap outside and on Escape. */
details.menu { position: relative; }
details.menu > summary { list-style: none; }
details.menu > summary::-webkit-details-marker { display: none; }
details.menu[open] > summary { background: var(--hover); color: var(--text); }
.mn { position: absolute; top: calc(100% + var(--sp-6)); right: 0; z-index: 4; display: grid; width: 216px; padding: var(--sp-4); background: var(--float); color: var(--text); border: 1px solid var(--line); border-radius: var(--radius-card); }
.mn a { gap: var(--sp-10); min-height: 44px; padding: 0 var(--sp-10); border-radius: var(--radius-inner); font-size: var(--text-row); text-decoration: none; }
.mn a svg { flex: none; color: var(--muted); }
@media (hover: hover) { .mn a:hover { background: var(--hover); } }
/* R70, R76, R365: the range, 24h to All between the two steps; a step with nowhere to go stays in place, faded. In the header from 1024 px a segmented control; below it one row under the band. */
nav.range { display: flex; align-items: center; }
.presets { display: flex; }
.presets a { justify-content: center; color: var(--muted); font-size: var(--text-meta); text-decoration: none; white-space: nowrap; }
.presets a[aria-current] { color: var(--text); font-weight: var(--weight-strong); }
@media (hover: hover) { .presets a:hover { color: var(--text); } }
a.step[aria-disabled] { cursor: default; }
a.step[aria-disabled] > svg { color: var(--ctl); }
nav.in-head { gap: var(--sp-2); }
nav.in-head .presets { gap: var(--sp-2); padding: var(--sp-2); background: var(--seg); border-radius: var(--radius-control); }
nav.in-head .presets a { min-height: 36px; padding: 0 var(--sp-12); border-radius: var(--radius-inner); }
nav.in-head .presets a[aria-current] { background: var(--segon); }
nav.in-row { width: 100%; max-width: var(--page-max); margin: 0 auto; padding: var(--sp-2) var(--sp-4) var(--sp-6); }
nav.in-row .presets { flex: 1 1 0; }
nav.in-row .presets a { position: relative; isolation: isolate; flex: 1 1 0; min-height: 44px; }
nav.in-row .presets a[aria-current]::before { content: ""; position: absolute; inset: var(--sp-6) var(--sp-4); z-index: -1; background: var(--seg); border-radius: var(--radius-card); }
/* R64, R151: the tabs under the header from 700 px; Health carries the state's shape when it is not Good. */
nav[aria-label="Tabs"] { display: flex; gap: var(--sp-24); border-bottom: 1px solid var(--line); }
nav[aria-label="Tabs"] a { gap: var(--sp-6); min-height: 44px; border-bottom: 2px solid transparent; color: var(--muted); text-decoration: none; white-space: nowrap; }
@media (hover: hover) { nav[aria-label="Tabs"] a:hover { color: var(--text); } }
nav[aria-label="Tabs"] a[aria-current] { border-bottom-color: var(--accent); color: var(--text); font-weight: var(--weight-strong); }
/* The look doc, Moving around: below 700 px a bar at the bottom, an icon and a word each; the current one in text with its icon in accent. */
nav.tabbar { position: fixed; right: 0; bottom: 0; left: 0; z-index: 4; display: flex; min-height: 64px; padding: 0 var(--sp-6); background: var(--card); border-top: 1px solid var(--line); }
nav.tabbar a { flex: 1 1 0; flex-direction: column; justify-content: flex-start; gap: var(--sp-2); padding-top: var(--sp-8); color: var(--muted); font-size: var(--text-axis); text-decoration: none; }
nav.tabbar a[aria-current] { color: var(--text); font-weight: var(--weight-strong); }
nav.tabbar a[aria-current] .ic { color: var(--accent); }
.tb-icon { position: relative; display: block; }
.tb-icon .ic { display: block; }
.tb-icon .state { position: absolute; top: calc(-1 * var(--sp-2)); right: calc(-1 * var(--sp-10)); width: 10px; height: 10px; }
@media (max-width: 699px) { body:has(> nav.tabbar) { padding-bottom: calc(var(--sp-40) + var(--sp-24)); } }
/* The short message that confirms a share; the script puts it in and takes it away. */
/* p.toast: the solid ground outranks the band's gradient (.band:not(rect)). */
p.toast { position: fixed; right: var(--sp-12); bottom: calc(var(--sp-40) + var(--sp-24) + var(--sp-12)); left: var(--sp-12); z-index: 5; display: flex; align-items: center; min-height: 54px; margin: 0; padding: 0 var(--sp-14); background: var(--float); border: 1px solid var(--line); border-radius: var(--radius-card); }
/* The foot: when the figures were updated and the next run, then Collection status. */
body > footer { display: flex; flex-wrap: wrap; align-items: center; column-gap: var(--sp-14); width: 100%; max-width: var(--page-max); margin: 0 auto; padding: var(--sp-20) var(--gutter) var(--sp-32); color: var(--muted); font-size: var(--text-meta); }
body > footer p { margin: 0; }
body > footer a { color: var(--muted); }
@media (hover: hover) { body > footer a:hover { color: var(--text); } }
@media (min-width: 700px) {
  .bar { gap: var(--sp-10); min-height: 68px; }
  a.brand { font-size: var(--text-title); }
  a.brand > svg { width: 24px; height: 24px; }
  .switcher select { min-height: 44px; padding-left: var(--sp-8); font-size: var(--text-title); }
  .caret { right: var(--sp-10); }
  .tools { margin-right: 0; }
  .ib { width: 40px; height: 40px; }
  .toast { right: var(--sp-24); bottom: var(--sp-24); left: auto; width: 420px; }
}
@media (max-width: 699px) {
  /* The one-page view's back link is the phone's title; the one in the page is for wider windows. */
  main a.back { display: none; }
}
main { width: 100%; max-width: var(--page-max); margin: 0 auto; padding: var(--sp-20) var(--gutter) var(--sp-24); }
/* The dates line: one line of the range and, when there is one, the range it is set against. */
p.dates { margin: var(--sp-2) 0 0; color: var(--muted); font-size: var(--text-meta); }
main > p.dates { margin-top: 0; }
/* R76: the dates line keeps one height whatever the range: three lines at 320 px, two to 699 px, one from 700 px. */
p.dates { min-height: 59px; }
@media (min-width: 360px) { p.dates { min-height: 39px; } }
@media (min-width: 700px) { p.dates { min-height: 20px; } }
/* R96, R140: a date or a time never breaks across lines; the line wraps between dates. */
time { white-space: nowrap; }
main > section ~ p { margin-top: var(--sp-24); }
main > section ~ p + p { margin-top: var(--sp-4); }
.title-row { display: flex; flex-wrap: wrap; align-items: flex-end; justify-content: space-between; gap: var(--sp-16); }

/* The order of pages and the chart type are segmented controls: a seg track, the picked option on segon with the one shadow. */
.segmented { display: flex; gap: var(--sp-2); padding: var(--sp-4); background: var(--seg); border-radius: var(--radius-control); }
.segmented a { min-height: var(--target-wide); padding: 0 var(--sp-10); border-radius: var(--radius-inner); color: var(--muted); font-size: var(--text-meta); text-decoration: none; white-space: nowrap; }
@media (hover: hover) { .segmented a:hover { background: var(--hover); } }
.grains a[aria-current], .segmented a[aria-current] { background: var(--segon); box-shadow: 0 1px 2px color-mix(in srgb, var(--text) 20%, transparent); /* allow: the one 1px shadow of the selected segment */ color: var(--text); font-weight: var(--weight-strong); }
input, button { min-height: var(--target); padding: 0 var(--sp-12); background: var(--card); color: var(--text); font: inherit; border: 1px solid var(--ctl); border-radius: var(--radius-control); transition: background-color var(--dur-fade) ease-out; }
select { min-height: var(--target); padding: 0 var(--sp-12); background: var(--card); color: var(--text); font: inherit; border: 1px solid var(--ctl); border-radius: var(--radius-control); }
input { width: 100%; }
button { font-weight: var(--weight-strong); cursor: pointer; }
@media (hover: hover) { button:hover { background: var(--hover); } }
.checks { display: grid; grid-template-columns: minmax(0, 1fr); gap: var(--card-gap); margin: var(--sp-8) 0 0; padding: 0; list-style: none; }
.check { display: grid; grid-template-columns: minmax(0, 1fr) auto; align-content: start; align-items: center; gap: var(--sp-4) var(--sp-12); }
.check h3 { grid-area: 1 / 1; margin: 0; }
section .check p { max-width: none; margin: 0; }
.check .check-state { grid-area: 1 / 2; display: flex; align-items: center; gap: var(--sp-8); color: var(--text); }
.check .check-figure { grid-area: 2 / 1; color: var(--text); font-size: var(--text-figure); font-weight: var(--weight-strong); line-height: 1.25; }
.check-series { grid-area: 2 / 2; }
.check .check-counts, .check .check-more, .check .explain { grid-column: 1 / -1; }
.check .check-more a { min-height: var(--target); }

main > section { margin-top: var(--sp-32); }
/* Every stack of cards is one --card-gap apart, on every page. */
main > .card, #zone > .card { margin-top: var(--card-gap); }
main > section > h2:has(a) { margin-bottom: var(--sp-4); }
h2 a { color: inherit; text-decoration: none; }
@media (hover: hover) { h2 a:hover { text-decoration: underline; } }
h3 { margin: var(--sp-16) 0 var(--sp-4); }
section p { max-width: 704px; margin: var(--sp-4) 0 var(--sp-8); color: var(--muted); font-size: var(--text-meta); }
dl { display: grid; grid-template-columns: minmax(0, 1fr); gap: 0; margin: 0; font-size: var(--text-meta); }
dt { margin-top: var(--sp-12); color: var(--muted); }
dd { margin: 0; }
ul { margin: var(--sp-4) 0; padding-left: var(--sp-24); }

/* R107: no table scrolls inside the page; a wide table of figures stacks on a phone instead (R111). */
table { width: 100%; border-collapse: collapse; font-size: var(--text-meta); }
caption { padding: var(--sp-4) 0; color: var(--muted); text-align: left; }
th, td { padding: var(--sp-4) var(--sp-8); border-bottom: 1px solid var(--row); font-weight: var(--weight-regular); text-align: left; vertical-align: baseline; }
td { text-align: right; }
thead th + th { text-align: right; }
thead th { background: var(--card); border-bottom-color: var(--ctl); color: var(--muted); font-weight: var(--weight-strong); }
/* R111: a head or a figure breaks between words only, never inside one. */
th, td { overflow-wrap: normal; word-break: keep-all; }

.legend { display: flex; flex-wrap: wrap; gap: var(--sp-4) var(--sp-16); min-height: 24px; margin: var(--sp-8) 0 var(--sp-4); padding: 0; color: var(--muted); font-size: var(--text-meta); list-style: none; }
.legend li { display: inline-flex; align-items: center; gap: var(--sp-8); }
.dot { flex: none; width: 10px; height: 10px; background: var(--accent); border-radius: 50%; }
.dot.c3xx { background: var(--ctl); }
.dot.cother { background: var(--ctl); }
.dot.k-gap { background: color-mix(in srgb, var(--previous) 12%, transparent); border: 1px dashed var(--ctl); border-radius: var(--radius-mark); }
.dot.k-unlisted { background: color-mix(in srgb, var(--previous) 8%, transparent); border: 1px solid var(--muted); border-radius: var(--radius-mark); }
.dot.k-pending { background: none; border: 1px dotted var(--muted); border-radius: var(--radius-mark); }
.dot.k-estimate { background: color-mix(in srgb, var(--accent) 50%, transparent); border: 1px dotted var(--accent); border-radius: var(--radius-mark); }
.dot.k-partial { background: color-mix(in srgb, var(--accent) 50%, transparent); border: 1px dashed var(--accent); border-radius: var(--radius-mark); }
/* One card, styled by this one rule: every box on every page takes it (the part is card.ts). A card whose list ends it reaches the bottom edge, and the card clips the last row to its corners. */
.card { padding: var(--card-pad-y) var(--card-pad-x); background: var(--card); border: 1px solid var(--line); border-radius: var(--radius-card); }
.card.rows-end { padding-bottom: 0; overflow: clip; }
.card.rows-only { padding-block: 0; overflow: clip; }
.card .note { margin: 0; color: var(--muted); }
/* The head of a card: title 16/600, its unit inline, context or a link at the right; one height whether or not there is an aside. */
.card-head { display: flex; flex-wrap: wrap; align-items: baseline; justify-content: space-between; gap: var(--sp-8); min-height: 28px; padding-bottom: var(--sp-8); }
.card-head h2 { min-width: 0; }
/* The unit is smaller than its title: a line box of its own size keeps it from growing the title line by a fraction of a pixel under some fonts. */
.card-head .unit { line-height: var(--leading-axis); }
.unit { color: var(--muted); font-size: var(--text-meta); font-weight: var(--weight-regular); }
section .card-head .aside { margin: 0; color: var(--muted); font-size: var(--text-meta); line-height: 1.25; text-align: right; }
.card-head .aside:has(.all-link) { display: flex; align-self: center; }
.looks { margin: 0; padding: 0; list-style: none; }
.looks li + li { margin-top: var(--sp-8); }
.banner { display: flex; align-items: flex-start; gap: var(--sp-10); width: 100%; min-height: var(--target); padding: var(--sp-12) var(--sp-16); background: var(--warnbg); border: 1px solid var(--warnline); border-radius: var(--radius-card); text-decoration: none; }
@media (hover: hover) { a.banner:hover { border-color: var(--warn); } }
.banner .state { display: inline-block; flex: none; width: 8px; height: 8px; margin-top: var(--sp-6); }
.look-body { flex: 1 1 0; min-width: 0; }
.look-title, .notice-title { font-weight: var(--weight-strong); }
.look-title::after { content: ":"; }
.look-site::after { content: ", "; }
.look-title { margin-right: var(--sp-4); }
.look-open { display: none; }
main > a.banner, main > section#banners { margin-top: var(--sp-16); }
#banners details { margin-top: var(--sp-8); }
#banners summary { display: flex; align-items: center; min-height: var(--target); padding: 0 var(--sp-16); border-radius: var(--radius-inner); cursor: pointer; }
@media (hover: hover) { #banners summary:hover { background: var(--hover); } }
.sites { display: grid; grid-template-columns: minmax(0, 1fr) auto minmax(64px, auto); column-gap: var(--sp-12); margin: 0; padding: 0; list-style: none; }
/* R171: the rows of a list share its column tracks, so a figure that outgrows its floor moves the column in every row. */
.sites > li, .movers > li { display: grid; grid-template-columns: subgrid; grid-column: 1 / -1; }
.sites > .site-head { display: none; }
.num { white-space: nowrap; }
/* R170, R171: a count is never broken; the figure columns below are auto tracks with a floor, so a long number widens its column and the name column, which can shrink, takes the loss. */
.c-visits, .c-views, .c-change, .c-share, .t-figure, .m-figure, .m-value, .big, .hl-num { white-space: nowrap; }
/* R154: visits and page views summed over all sites; two small cards on a phone, a line beside the title from 700 px. */
.totals { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: var(--card-gap); width: 100%; margin: 0; padding: 0; list-style: none; }
.total { display: flex; flex-direction: column; gap: var(--sp-2); }
.t-line { display: flex; flex-direction: column; align-items: flex-start; }
.totals .t-figure { font-size: var(--text-figure); font-weight: var(--weight-strong); line-height: 1.25; }
/* R155: one site, one row of its card: state shape, name, visits, change. */
/* One row: a subgrid line of its list, at least 44 px, a row divider above it; it runs the card's full width and its text keeps the card's padding. A figure is 14/600 and right-aligned. */
${ROWS} { display: grid; grid-template-columns: subgrid; grid-column: 1 / -1; gap: var(--sp-12); }
${ROWS}, .more-row, .status .rows li { align-items: center; min-height: 44px; margin-inline: calc(-1 * var(--card-pad-x)); padding-inline: var(--card-pad-x); border-top: 1px solid var(--row); text-decoration: none; transition: background-color var(--dur-fade) ease-out; }
:is(${ROWS}) :is(.c-visits, .c-views, .hl-num) { font-weight: var(--weight-strong); text-align: right; }
/* One column-head row: 12/400 capitals in muted, one height; the rows under it carry the divider. */
.col-head { min-height: 36px; border-top: 0; color: var(--muted); font-size: var(--text-axis); font-weight: var(--weight-regular); letter-spacing: var(--tracking-caps); text-transform: uppercase; }
.col-head :is(.c-visits, .c-views, .hl-num) { font-weight: var(--weight-regular); }
/* R314: every head over a figure or change column is right-aligned with its figures, at every width. */
.col-head > :not(:first-child) { justify-self: end; text-align: right; }
@media (hover: hover) { a.site-row:hover, a.mover-row:hover, a.top-row:hover, a.page-row:hover { background: var(--hover); } }
.site-row .c-name { display: flex; align-items: center; gap: var(--sp-8); min-width: 0; }
.trunc { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.c-change { text-align: right; }
.prev { color: var(--muted); font-size: var(--text-meta); font-weight: var(--weight-regular); white-space: nowrap; }
/* R148, R149: the one change part: arrow, sign and whole percentage; better is positive, worse negative, under 2% and words muted. */
.chg { font-size: var(--text-meta); font-weight: var(--weight-strong); white-space: nowrap; }
.chg-pos { color: var(--pos); }
.chg-neg { color: var(--neg); }
.chg-flat, .chg-word { color: var(--muted); }
/* R267, R268: a Rising or Falling row: path with its site and the site's change under it, the dots, page views, change; the dots keep their place below 700 px. */
.movers { display: grid; grid-template-columns: minmax(0, 1fr) auto; column-gap: var(--sp-12); margin: 0; padding: 0; list-style: none; }
.mover-row { padding-block: var(--sp-8); grid-template-areas: "path views" "site delta"; gap: var(--sp-2) var(--sp-12); }
.mover-row .c-path { display: contents; }
.mover-row .c-path .trunc { grid-area: path; }
.movers-pair { margin-top: var(--card-gap); grid-template-columns: repeat(auto-fit, minmax(min(100%, 520px), 1fr)); }
.mover-row .c-site { grid-area: site; min-width: 0; overflow: hidden; color: var(--muted); font-size: var(--text-meta); text-overflow: ellipsis; white-space: nowrap; }
.mover-row .c-views { grid-area: views; }
.mover-row .c-change { grid-area: delta; }
/* R161, R162, R164: the lists under the Traffic chart, on the Final board. */
.traffic-lists { display: flex; flex-direction: column; gap: var(--card-gap); margin-top: var(--card-gap); }
.all-link { position: relative; align-self: center; z-index: 1; display: inline-flex; align-items: center; min-height: 44px; margin-block: calc(-1 * var(--sp-12)); color: var(--muted); font-size: var(--text-meta); text-decoration: none; white-space: nowrap; gap: var(--sp-4); }
@media (hover: hover) { .all-link:hover { text-decoration: underline; } }
.all-long { display: none; }
.share-row .c-views { font-weight: var(--weight-strong); text-align: right; }
.card:has(> .top-row) { display: grid; grid-template-columns: minmax(0, 1fr) auto minmax(64px, auto); column-gap: var(--sp-12); }
.card:has(> .share-row) { display: grid; grid-template-columns: minmax(0, 1fr) minmax(56px, auto) minmax(36px, auto); column-gap: var(--sp-8); }
.card:has(> .top-row) > :not(.top-row), .card:has(> .share-row) > :not(.share-row) { grid-column: 1 / -1; }
/* Cards side by side share one height, so an open list never leaves a hole beside it; their rows keep to the top. */
.list-pair, .share-pair { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 380px), 1fr)); align-items: stretch; gap: var(--card-gap); }
.list-pair > .card, .share-pair > .card, .hl-pair > * { align-content: start; }
.list-card { position: relative; }
.share-row { display: grid; grid-template-columns: subgrid; grid-column: 1 / -1; align-items: center; gap: var(--sp-8); min-height: 44px; }
.share-name { position: relative; display: block; min-width: 0; }
.share-name i { position: absolute; top: var(--sp-4); bottom: var(--sp-4); left: 0; background: var(--share); border-radius: var(--radius-inner); }
.share-name .trunc { position: relative; display: block; padding: var(--sp-6) var(--sp-8); }
.c-share { color: var(--muted); font-size: var(--text-meta); text-align: right; }
/* R162: the rows past the sixth open in place, in the same rows, under one "Show N more" row. */
.share-row.share-rest { display: none; }
.more-toggle:checked ~ .share-row.share-rest { display: grid; }
/* The busiest stretch is a sentence of the card, not context: it keeps its place on a phone, under the title. */
section .card-head .aside.busiest { flex: 1 1 100%; color: var(--muted); font-size: var(--text-meta); line-height: 1.5; text-align: left; }
section .card-head .aside.busiest strong { color: var(--text); }
/* R276: the weekday names sit left of the grid at every width: two letters on a phone, three from 700 px. */
.hours { --hours-days: var(--sp-24); }
.hours-body { display: grid; grid-template-columns: var(--hours-days) minmax(0, 1fr); gap: var(--sp-8); margin-top: var(--sp-8); }
.hours-days { display: grid; grid-template-rows: repeat(7, 1fr); gap: var(--sp-2); align-items: center; color: var(--muted); font-size: var(--text-axis); }
.day-long { display: none; }
.hours-grid { display: grid; grid-template-columns: repeat(24, minmax(0, 1fr)); gap: var(--sp-2); }
.hc { aspect-ratio: 1; border-radius: var(--radius-mark); }
${stepRules(".hc.s", HOURS_STEPS)}
.hours-axis { display: flex; justify-content: space-between; padding: var(--sp-8) 0 var(--sp-8) calc(var(--hours-days) + var(--sp-8)); color: var(--muted); font-size: var(--text-axis); }
.axis-wide { display: none; }
.share-cols { display: grid; grid-template-columns: minmax(0, 1fr); gap: var(--sp-16); }
.share-col h3 { margin: 0 0 var(--sp-8); color: var(--muted); font-size: var(--text-axis); font-weight: var(--weight-regular); letter-spacing: var(--tracking-caps); text-transform: uppercase; }
.share-card .share-bar { margin-bottom: var(--sp-10); }
.share-bar { display: flex; gap: var(--sp-2); height: 10px; overflow: hidden; border-radius: var(--radius-inner); }
.share-bar > div { flex-basis: 0; min-width: 0; }
.share-legend { display: flex; flex-wrap: wrap; gap: var(--sp-6) var(--sp-14); margin: 0; padding: 0; color: var(--text); font-size: var(--text-meta); list-style: none; }
.share-legend li { display: flex; align-items: center; gap: var(--sp-6); }
.sw { flex: none; width: 9px; height: 9px; border-radius: var(--radius-mark); }
${stepRules(".sh", SHARE_STEPS)}
${Array.from({ length: 100 }, (_, i) => `.fg${i + 1} { flex-grow: ${i + 1}; }`).join("\n")}
${Array.from({ length: 21 }, (_, i) => `.pw${i * 5} { width: ${i * 5}%; }`).join("\n")}
@media (min-width: 700px) {
  .share-card .share-bar { margin-bottom: var(--sp-12); }
  .share-legend { gap: var(--sp-6) var(--sp-16); }
  .sw { width: 10px; height: 10px; border-radius: var(--radius-mark); }
  .all-long { display: inline; }
  .all-link { font-size: var(--text-body); }
  .share-name .trunc { padding: var(--sp-6) var(--sp-10); }
  .share-cols { grid-template-columns: repeat(2, minmax(0, 1fr)); gap: var(--sp-32); }
  section .card-head .aside.busiest { flex: 0 1 auto; color: var(--muted); font-size: var(--text-meta); line-height: 1.25; text-align: right; }
  .hours { --hours-days: var(--sp-32); }
  .day-long { display: inline; }
  .day-short { display: none; }
  .hours-days { gap: var(--sp-4); height: 150px; }
  .hours-grid { grid-template-rows: repeat(7, 1fr); gap: var(--sp-4); height: 150px; }
  .hc { aspect-ratio: auto; border-radius: var(--radius-mark); }
  .axis-wide { display: inline; }
}
.state, svg.state[role="img"] { display: inline-block; flex: none; width: 8px; height: 8px; max-width: none; }
/* A dot sits on the middle of the lowercase letters beside it, a little below the line's middle. */
.state { translate: 0 1.5px; /* allow: optical nudge of the state mark onto the text line */ }
.state-none { color: var(--muted); }
.state.good { fill: var(--pos); }
.state.warn { fill: var(--warn); }
.state.bad { fill: var(--neg); }
.visually-hidden { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }

svg:is([role="img"], [role="group"]) { display: block; width: 100%; max-width: 832px; height: auto; overflow: visible; }
.grid line { stroke: var(--row); }
.axis line { stroke: var(--ctl); }
/* R102: the labels are text around the plot at one fixed size, whatever the width of the card; the value labels sit on the grid lines of the plot. */
.chart { display: grid; grid-template-columns: auto minmax(0, 1fr); column-gap: var(--sp-8); padding-top: var(--sp-8); }
.y-axis { grid-column: 1; grid-row: 1; display: flex; flex-direction: column; justify-content: space-between; margin: calc(-1 * var(--sp-8)) 0; text-align: right; }
.plot { grid-column: 2; grid-row: 1; position: relative; min-width: 0; }
.x-axis { grid-column: 2; grid-row: 2; display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: var(--sp-8); margin-top: var(--sp-4); }
.y-axis span, .x-axis span, .threshold-label { color: var(--muted); font-size: var(--text-axis); line-height: var(--leading-axis); }
.y-axis span { font-variant-numeric: tabular-nums; white-space: nowrap; }
.x-axis > span:nth-child(2) { text-align: center; }
.x-axis .tick-date, .x-axis .tick-time { display: block; white-space: nowrap; }
.x-axis > span:nth-child(3) { text-align: right; }
.threshold-label { position: absolute; right: 0; transform: translateY(-100%); pointer-events: none; }
${AT_RULES}
${ON_RULES}
${READ_RULES}
/* R105: the reading beside the bucket read, placed by the script; it never takes a hit from the pointer. */
.reading { position: absolute; top: 0; z-index: 2; width: max-content; margin: 0; padding: var(--sp-4) var(--sp-8); background: var(--card); border: 1px solid var(--ctl); border-radius: var(--radius-control); color: var(--text); font-size: var(--text-meta); line-height: var(--leading-meta); pointer-events: none; }
.read { fill: var(--card); stroke: var(--text); stroke-width: 2; vector-effect: non-scaling-stroke; pointer-events: none; }
.read.now { stroke: var(--accent); }
.read.then { stroke: var(--previous); }
.read.c2xx { stroke: var(--pos); }
.read.c3xx { stroke: var(--ctl); }
.read.c4xx { stroke: var(--warn); }
.read.c5xx { stroke: var(--neg); }
.bar { fill: var(--accent); rx: 2px; }
.bar.estimate { fill: color-mix(in srgb, var(--accent) 50%, transparent); stroke: var(--accent); stroke-dasharray: 1 2; }
.bar.partial { fill: color-mix(in srgb, var(--accent) 50%, transparent); stroke: var(--accent); stroke-dasharray: 3 2; }
.bar.zero { stroke: var(--muted); }
.gap { fill: color-mix(in srgb, var(--previous) 12%, transparent); stroke: var(--ctl); stroke-dasharray: 2 3; }
.unlisted { fill: color-mix(in srgb, var(--previous) 8%, transparent); stroke: var(--muted); }
.pending { fill: none; stroke: var(--muted); stroke-dasharray: 1 3; }
/* An hourly bucket inside a run keeps its fill and readout; the run's one box draws the edge. */
.thin { stroke: none; }
.run { fill: none; pointer-events: none; }
.threshold { stroke: var(--muted); stroke-dasharray: 6 3; }
.bar.seg { rx: 0; stroke: var(--card); }
.bar.seg.c2xx { fill: var(--pos); }
.bar.seg.c3xx { fill: var(--ctl); }
.bar.seg.c4xx { fill: var(--warn); }
.bar.seg.c5xx { fill: var(--neg); }
.bar.seg.cother { fill: var(--ctl); }
.bar.seg.s0 { fill: var(--accent); }
.bar.seg.s1 { fill: color-mix(in srgb, var(--accent) 70%, var(--card)); }
.bar.seg.s2 { fill: color-mix(in srgb, var(--accent) 45%, var(--card)); }
.bar.seg.s3 { fill: color-mix(in srgb, var(--accent) 25%, var(--card)); }
.bar.seg.s4 { fill: color-mix(in srgb, var(--accent) 15%, var(--card)); }
.bar.seg.s5 { fill: color-mix(in srgb, var(--accent) 9%, var(--card)); }
.bar.seg.s6 { fill: color-mix(in srgb, var(--ctl) 60%, var(--card)); }
.bar.seg.s7 { fill: color-mix(in srgb, var(--ctl) 35%, var(--card)); }
.bar.seg.s8 { fill: var(--ctl); }
.bar.seg.partial, .bar.seg.estimate { stroke: var(--text); }
.bar.seg.partial { stroke-dasharray: 2 2; }
.bar.seg.estimate { stroke-dasharray: 1 2; }
.bar.seg.estimate.partial { stroke-dasharray: 4 2 1 2; }

.t-label { color: var(--muted); font-size: var(--text-meta); }
.t-figure { font-size: var(--text-key); font-weight: var(--weight-strong); line-height: 1.25; }
.t-marks { color: var(--muted); font-size: var(--text-axis); font-weight: var(--weight-regular); }
.mark-incomplete { display: inline-flex; vertical-align: calc(0.5cap - 6px); /* allow: the 12 px icon centred on the cap height of the figure beside it */ margin-left: var(--sp-4); }
.incomplete-note > .mark-incomplete { margin-left: 0; }
/* R259, R261: the link ends a sentence and flows with it; its hit area is 44 px, its line and the padding around it. R260: a figure and its marks are one unbreakable unit, so a mark never wraps to a line of its own. */
.missed-note { grid-column: 1 / -1; display: block; color: var(--muted); font-size: var(--text-meta); }
.missed-note { padding-block: calc((var(--target) - 1lh) / 2); margin-block: calc((var(--target) - 1lh) / -2); }
.incomplete-note a, .card .note a { display: inline-block; min-height: 0; padding-block: calc((var(--target) - 1lh) / 2); margin-block: calc((var(--target) - 1lh) / -2); }
.mark-incomplete circle { stroke: var(--muted); stroke-width: 1.3px; fill: none; }
.mark-incomplete path { fill: var(--muted); }
.t-change { font-size: var(--text-meta); font-weight: var(--weight-strong); }
.t-prev { color: var(--muted); font-size: var(--text-meta); }
/* R264: the opening sentence of the overview, under the dates; its link is part of the sentence and keeps a 44 px hit area through its padding. R266: the Today so far card is one line of label, figure, change and the usual figure; below 700 px the usual figure takes the next line, under the label, as frame M1 draws it. */
.title:has(.sentence) { flex: 1 1 60%; min-width: 0; }
p.sentence { max-width: 46rem; margin: var(--sp-16) 0 0; color: var(--text); font-size: var(--text-title); line-height: 1.5; }
.sentence strong, .sentence a { font-weight: var(--weight-strong); }
.sentence .look-line { display: block; margin-top: var(--sp-4); }
.sentence a { display: inline-block; min-height: 0; padding-block: calc((var(--target) - 1lh) / 2); margin-block: calc((var(--target) - 1lh) / -2); }
.card.today { display: flex; flex-wrap: wrap; align-items: baseline; gap: var(--sp-4) var(--sp-12); }
.today-line { display: flex; flex-wrap: wrap; align-items: baseline; gap: var(--sp-4) var(--sp-12); max-width: none; margin: 0; }
.card.today .t-label { margin: 0; }
.card.today .t-figure { font-size: var(--text-figure); }
@media (max-width: 699px) { .today-line { display: contents; } .today-line .t-prev { flex-basis: 100%; } }
.t-series { grid-row: 5; align-self: end; }
/* R157 to R160: the Traffic card: four measures in a row over one chart; the picked measure is full strength with a bar under it. */
.chart-card.measure-card { margin-top: 0; padding: 0; overflow: hidden; }
.measures { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 170px), 1fr)); margin: 0; padding: 0; border-bottom: 1px solid var(--line); list-style: none; }
.measures li { display: grid; }
a.measure { display: flex; flex-direction: column; align-items: flex-start; gap: var(--sp-2); padding: var(--sp-14) var(--card-pad-x) calc(var(--sp-14) - 3px); /* allow: the 3px bottom border is part of the 14 px */ background: var(--card); border-bottom: 3px solid transparent; text-decoration: none; transition: background-color var(--dur-fade) ease-out; }
a.measure[aria-current="true"] { border-bottom-color: var(--accent); }
/* A measure not picked is told by its figure in muted, a colour that keeps 4.5:1, never by opacity; the picked one is in text with the accent bar under it. */
a.measure:not([aria-current="true"]) .m-value { color: var(--muted); }
/* A measure lights up on hover like every control: the hover ground and its figure in text. */
@media (hover: hover) { a.measure:hover { background: var(--hover); } }
@media (hover: hover) { a.measure:hover .m-value { color: var(--text); } }
.m-label { color: var(--muted); font-size: var(--text-meta); }
.m-line { display: flex; flex-wrap: wrap; align-items: baseline; gap: 0 var(--sp-8); }
.m-value { font-size: var(--text-key); font-weight: var(--weight-strong); letter-spacing: var(--tracking-key); }
.m-value + .mark-incomplete { font-size: var(--text-key); }
.m-change { font-size: var(--text-meta); font-weight: var(--weight-strong); white-space: nowrap; }
.m-vs { color: var(--muted); font-size: var(--text-axis); }
.measure-body { display: flex; flex-direction: column; gap: var(--sp-10); padding: var(--sp-12) var(--card-pad-x) var(--card-pad-y); }
/* R159: the head keeps the height of Per day / Per hour (36 px links in 3 px of padding) where they are absent, so the chart does not move. */
.measure-head { display: flex; flex-wrap: wrap; align-items: center; gap: var(--sp-8) var(--sp-16); min-height: 42px; }
.measure-card .chart-readout, .path-readout { display: flex; flex: 1 1 auto; flex-wrap: wrap; align-items: center; gap: var(--sp-4) var(--sp-16); min-width: 0; height: auto; margin: 0; overflow: visible; line-height: 1.5; white-space: normal; }
.r-day, .r-cur, .r-prev { display: inline-flex; align-items: center; gap: var(--sp-6); }
.r-tag, .r-prev { color: var(--muted); }
.r-name { color: var(--text); font-weight: var(--weight-strong); }
.r-prev { font-size: var(--text-body); }
.r-sw { flex: none; }
.sw-now { fill: none; stroke: var(--accent); stroke-width: 2.5; }
.sw-then { fill: none; stroke: var(--previous); stroke-width: 1.5; stroke-dasharray: 4 3; }
.grains { display: flex; gap: var(--sp-2); margin-left: auto; padding: var(--sp-4); background: var(--seg); border-radius: var(--radius-control); }
.grains a { min-height: var(--target-wide); padding: 0 var(--sp-10); border-radius: var(--radius-inner); color: var(--muted); font-size: var(--text-meta); text-decoration: none; white-space: nowrap; }
@media (hover: hover) { .grains a:hover { background: var(--hover); } }
/* R307, R315: the chart type control is a grain control of icon segments; the fill of the line icon is a colour mix, not opacity. */
.ctype { margin-right: var(--sp-8); }
.grains.ctype + .grains { margin-left: 0; }
.ct-ico { display: inline-flex; align-items: center; justify-content: center; min-width: 36px; }
.ct-ico .ar { fill: color-mix(in srgb, currentColor 22%, transparent); stroke: none; }
.pv-head { display: flex; align-items: center; justify-content: space-between; gap: var(--sp-12); }
.measure-card .plot > svg { width: 100%; height: 260px; }
.measure-card .guides, .measure-card .baseline { fill: none; stroke-width: 1; vector-effect: non-scaling-stroke; }
.measure-card .guides { stroke: var(--row); }
.measure-card .baseline { stroke: var(--ctl); }
.measure-chart path.then, .measure-chart path.now { fill: none; stroke-linecap: round; stroke-linejoin: round; vector-effect: non-scaling-stroke; }
.measure-chart path.soft { stroke: none; }
.area-top { stop-color: var(--accent); stop-opacity: 0.2; }
.area-bottom { stop-color: var(--accent); stop-opacity: 0; }
.measure-chart path.then { stroke: var(--previous); stroke-width: 1.5; stroke-dasharray: 5 5; }
.measure-chart path.then.dot { fill: none; stroke-width: 3; stroke-dasharray: none; stroke-linecap: round; }
.measure-chart path.now { stroke: var(--accent); stroke-width: 2.5; }
.measure-card.per-hour .measure-chart path.now { stroke-width: 1.5; }
.measure-chart path.now.partial { stroke-dasharray: 2 4; }
.measure-card .guide, .day-bars .guide { stroke-dasharray: none; stroke-opacity: 0.3; }
.measure-card .x-axis span { font-size: var(--text-axis); }
/* R271: the peak ring and its multiple sit over the plot and take no pointer; the line under the chart is the reading. */
.measure-card .plot > svg.peak-mark { position: absolute; inset: 0; width: 100%; height: 100%; overflow: visible; pointer-events: none; }
/* R316, R317, R320: the ring is at the bucket's centre; the tag is level with it (the box is 24 px, centred on the ring), 6 px clear of the ring's edge (10 px from its centre), on its right or its left; at the plot's top its top sits on the edge. */
.peak-box { overflow: visible; transform-box: fill-box; }
.peak-box.edge-r { transform: translate(0, -50%); }
.peak-box.edge-l { transform: translate(-100%, -50%); }
.peak-box.peak-top.edge-r { transform: none; }
.peak-box.peak-top.edge-l { transform: translate(-100%, 0); }
.peak-dot { fill: var(--card); stroke: var(--accent); stroke-width: 2; }
@media (max-width: 699px) {
  .peak-box.peak-top-narrow { y: 0; }
  .peak-box.peak-top-narrow.edge-r { transform: none; }
  .peak-box.peak-top-narrow.edge-l { transform: translate(-100%, 0); }
}
/* R289, R291, R306: the bars are an svg of their own under the chart's, in percent of the plot so their corners stay round; the chart's svg (the comparison line, the pointer rule) lies over them. */
.measure-card .plot > svg.bars { position: absolute; inset: 0 auto auto 0; overflow: visible; pointer-events: none; }
.measure-card .plot > svg.measure-chart { position: relative; }
.measure-card .plot > svg.read-marks { position: absolute; inset: 0; width: 100%; height: 100%; overflow: visible; pointer-events: none; }
.bars rect.bar { rx: var(--sp-4); }
.bars.touching rect.bar { rx: 0; }
/* The count bars of both charts: the bar token, and the bar read in barread, 2.1:1 against the others in both themes. */
.bars rect.bar { fill: var(--bar); }
.bars rect.bar.estimate, .bars rect.bar.partial { fill: color-mix(in srgb, var(--bar) 50%, transparent); stroke: var(--bar); }
.bars rect.bar.on { fill: var(--barread); }
.bars rect.bar.on.estimate, .bars rect.bar.on.partial { fill: color-mix(in srgb, var(--barread) 50%, transparent); stroke: var(--barread); }
.peak-box.edge-r .peak-tag span { margin-left: calc(var(--sp-4) + var(--sp-6)); }
.peak-box.edge-l .peak-tag span { margin: 0 calc(var(--sp-4) + var(--sp-6)) 0 auto; }
.peak-tag { display: flex; align-items: center; height: 100%; }
.peak-tag span { padding: var(--sp-2) var(--sp-8); background: var(--card); border: 1px solid var(--line); border-radius: var(--radius-inner); color: var(--text); font-size: var(--text-meta); line-height: var(--leading-meta); white-space: nowrap; }
/* R272: the buckets before the first stored hour are one band with its edge; its label sits in it, or above the plot where it is narrower than the text with room either side (the longest label is about 8.5rem). */
.measure-chart rect.band { fill: color-mix(in srgb, var(--previous) 12%, transparent); stroke: none; }
.measure-chart path.band-edge { fill: none; stroke: var(--ctl); stroke-width: 1; stroke-dasharray: 2 3; vector-effect: non-scaling-stroke; }
.measure-card .plot > svg.band-mark { position: absolute; inset: 0; width: 100%; height: 100%; overflow: visible; pointer-events: none; }
.band-mark foreignObject { overflow: visible; }
.band-box { container-type: inline-size; position: relative; display: flex; align-items: center; justify-content: center; height: 100%; }
.band-label { color: var(--muted); font-size: var(--text-meta); line-height: 1.5; white-space: nowrap; }
@container (width < 9.5rem) { .band-label { position: absolute; left: 0; bottom: calc(100% + var(--sp-2)); } }
/* R273: the three labels of an hours axis: the first and the last in their corners, midnight at its own hour. */
.x-axis.hours { position: relative; }
.x-axis.hours > span:nth-child(2) { position: absolute; transform: translateX(-50%); text-align: left; white-space: nowrap; }
.x-axis.hours > span:nth-child(3) { grid-column: 3; }
.x-axis.hours > span:first-child { white-space: nowrap; }
.peak-line { margin: var(--sp-10) 0 0; max-width: none; color: var(--muted); font-size: var(--text-body); line-height: 1.5; }
.peak-line strong { color: var(--text); font-weight: var(--weight-strong); }
@media (max-width: 699px) {
  .measure-card .x-axis { display: flex; justify-content: space-between; }
  .measure-card .x-axis > span:nth-child(2) { display: none; }
}
.chart-card h3 { margin: 0; }
/* R83, R105: the readout line is the peak as served and keeps its own height; the reading of a bucket is beside the bucket. */
section .chart-readout { max-width: none; height: 20px; margin: var(--sp-4) 0 var(--sp-8); overflow: hidden; line-height: var(--leading-line); text-overflow: ellipsis; white-space: nowrap; }
.plot > svg:is([role="img"], [role="group"]) { max-width: none; }
/* R83: a vertical swipe on a plot still scrolls the page; the guide line is shown by the script through its display attribute. */
.plot > svg { touch-action: pan-y; }
svg.day-bars { touch-action: pan-y; }
main:focus { outline: none; }
.guide { stroke: var(--text); stroke-width: 1; stroke-dasharray: 4 3; vector-effect: non-scaling-stroke; pointer-events: none; }
/* R86: the field and the empty row are made by the script; the status is read aloud, not seen. */
.chart-card .legend { min-height: 48px; }
.chart-card summary { display: flex; align-items: center; min-height: var(--target); margin-inline: calc(-1 * var(--sp-12)); padding-inline: var(--sp-12); border-radius: var(--radius-inner); cursor: pointer; }
@media (hover: hover) { .chart-card summary:hover { background: var(--hover); } }
.chart-card summary::before { content: "\\25B8"; width: 16px; color: var(--muted); }
.chart-card details[open] summary::before { content: "\\25BE"; }
.chart-card details .tablebox { border-top: 1px solid var(--line); }
.chart-card caption { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }

/* Health (R280, R282): the cards of checks not Good, the Good list, then the sections; self-contained, every rule starts with .hl. */
.hl { display: flex; flex-direction: column; gap: var(--card-gap); margin-top: var(--sp-16); }
.hl p, .hl ul { max-width: none; margin: 0; padding: 0; list-style: none; }
.hl-title { display: flex; flex-wrap: wrap; align-items: baseline; gap: var(--sp-6) var(--sp-14); }
.hl-title .hl-muted { font-size: var(--text-body); }
/* The label keeps its text baseline, so it lines up with the text beside it; the dot sits 1 px up from the baseline, centred on the figures and capitals. */
.hl-state { display: inline-block; font-weight: var(--weight-strong); white-space: nowrap; }
.hl-state > .state { vertical-align: 1px; /* allow: optical nudge of the state mark onto the text baseline */ translate: none; margin-right: var(--sp-6); }
.hl-s-good { color: var(--pos); }
.hl-s-warn { color: var(--warn); }
.hl-s-bad { color: var(--neg); }
.hl-s-none { color: var(--muted); }
.hl-title h1 { font-size: var(--text-figure); }
.hl-muted { color: var(--muted); font-size: var(--text-meta); }
.hl-small { font-size: var(--text-axis); }
.hl-bold { font-weight: var(--weight-strong); }
.hl-checks { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 250px), 1fr)); gap: var(--card-gap); }
.hl .hl-check { display: flex; flex-direction: column; align-items: flex-start; gap: var(--sp-4); min-height: 0; }
.hl .hl-check.hl-warn { background: var(--warnbg); border-color: var(--warnline); }
.hl .hl-check.hl-bad { background: var(--badbg); border-color: color-mix(in srgb, var(--neg) 40%, var(--line)); }
.hl-check .hl-state { font-size: var(--text-meta); }
.hl-name { font-weight: var(--weight-strong); }
.hl-value { font-size: var(--text-figure); font-weight: var(--weight-strong); }
.hl-goodlist { display: flex; flex-direction: column; }
.hl-grow { display: flex; align-items: baseline; gap: var(--sp-8); margin-inline: calc(-1 * var(--card-pad-x)); padding: var(--sp-10) var(--card-pad-x); border-top: 1px solid var(--line); }
.hl-grow .hl-name { flex: 1 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-weight: var(--weight-regular); }
.hl-grow .hl-value { flex: none; min-width: 80px; text-align: right; font-size: var(--text-body); }
svg.hl-days { display: none; overflow: hidden; flex: none; align-self: center; width: 120px; max-width: 120px; height: var(--sp-16); }
@media (min-width: 700px) { svg.hl-days { display: block; margin-right: var(--sp-16); } }
.hl-bar-good { fill: var(--pos); }
.hl-bar-warn { fill: var(--warn); }
.hl-bar-bad { fill: var(--neg); }
.hl-figure { display: flex; align-items: baseline; gap: var(--sp-8); }
.hl .hl-served { display: flex; flex-direction: column; gap: var(--sp-4); }
.hl .hl-chart .chart-readout { height: auto; margin: 0; overflow: visible; color: var(--text); font-size: var(--text-body); line-height: 1.25; text-align: left; white-space: normal; }
.hl .hl-chart .read, .hl .hl-chart .reading { display: none; }
.hl .hl-chart .plot > svg { width: 100%; height: 200px; }
.hl .hl-chart .axis line { stroke: var(--ctl); vector-effect: non-scaling-stroke; }
.hl .hl-chart .x-axis { color: var(--muted); font-size: var(--text-axis); }
.dot.sq { border-radius: var(--radius-mark); }
.dot.c2xx { background: var(--pos); }
.dot.c4xx { background: var(--warn); }
.dot.c5xx { background: var(--neg); }
/* The other class would share the redirect colour; it takes the muted one here. */
.hl .hl-chart .bar.seg.cother, .hl .hl-chart .dot.cother { fill: var(--muted); background: var(--muted); }
.hl .hl-chart .legend { min-height: 0; margin: var(--sp-8) 0 0; }
/* R283: the worst day above a share chart; each bar takes the colour its own day would be rated (all muted when the check is not measured) and its limits are dashed lines in the limit's colour. */
.hl .hl-worst { margin-bottom: var(--sp-8); color: var(--text); font-size: var(--text-body); line-height: var(--leading-line); }
.hl .hl-chart .bar.tone-good { fill: var(--pos); }
.hl .hl-chart .bar.tone-warn { fill: var(--warn); }
.hl .hl-chart .bar.tone-bad { fill: var(--neg); }
.hl .hl-chart .bar.tone-none { fill: var(--muted); }
.hl .hl-chart .limit { stroke-width: 1; stroke-dasharray: 4 3; vector-effect: non-scaling-stroke; }
.hl .hl-chart .limit-warn { stroke: var(--warn); }
.hl .hl-chart .limit-bad { stroke: var(--neg); }
.dot.k-lim-warn, .dot.k-lim-bad { width: 16px; height: 0; background: none; border-radius: 0; }
.dot.k-lim-warn { border-top: 2px dashed var(--warn); }
.dot.k-lim-bad { border-top: 2px dashed var(--neg); }
.hl-pair { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 380px), 1fr)); align-items: stretch; gap: var(--card-gap); }
/* R281: the line, the Good band and the Bad limit share one plot; their names sit in a gutter beside it, never over the line. */
.hl-plot { display: grid; grid-template-columns: minmax(0, 1fr) calc(var(--sp-40) * 3); align-items: start; align-self: stretch; gap: var(--sp-8); margin-top: var(--sp-8); }
.hl-spark { display: block; width: 100%; height: 70px; overflow: hidden; }
.hl-gutter { display: block; width: 100%; height: 70px; overflow: visible; }
.hl-lim { fill: var(--muted); font-size: var(--text-axis); }
.hl-band { fill: color-mix(in srgb, var(--pos) 14%, transparent); }
.hl-good { fill: none; stroke: var(--pos); stroke-width: 1; vector-effect: non-scaling-stroke; }
.hl-limit { fill: none; stroke: var(--neg); stroke-width: 1; stroke-dasharray: 3 4; vector-effect: non-scaling-stroke; }
.hl-line { fill: none; stroke-width: 2; stroke-linecap: round; stroke-linejoin: round; vector-effect: non-scaling-stroke; }
/* R281: each zone's copy of the line takes that zone's colour. */
.hl-line.z-good { stroke: var(--pos); }
.hl-line.z-warn { stroke: var(--warn); }
.hl-line.z-bad { stroke: var(--neg); }
.hl-rows { display: grid; grid-template-columns: minmax(0, 1fr) minmax(64px, auto); column-gap: var(--sp-12); }
.hl-rows:has(> .hl-wrow) { grid-template-columns: minmax(0, 1fr) repeat(4, minmax(88px, auto)); }
/* R284: the folded sections are one card of details rows; a row is a summary of at least 44 px and its section opens under it. */
.hl-folds { padding-block: 0; overflow: clip; }
.hl-fold + .hl-fold { border-top: 1px solid var(--row); }
.hl-fold-head, .hl-raw-head { display: flex; align-items: center; gap: var(--sp-8); min-height: 44px; margin-inline: calc(-1 * var(--card-pad-x)); padding-inline: var(--card-pad-x); cursor: pointer; list-style: none; transition: background-color var(--dur-fade) ease-out; }
.hl-fold-head::-webkit-details-marker, .hl-raw-head::-webkit-details-marker { display: none; }
@media (hover: hover) { .hl-fold-head:hover, .hl-raw-head:hover { background: var(--hover); } }
.hl-fold-head:focus-visible, .hl-raw-head:focus-visible { outline: 2px solid var(--accent); outline-offset: -2px; }
.hl-fold-name { flex: none; }
.hl-fold-figure { min-width: 0; overflow: hidden; color: var(--muted); font-size: var(--text-meta); text-overflow: ellipsis; white-space: nowrap; }
.hl-fold-head .chev, .hl-raw-head .chev { margin-left: auto; color: var(--muted); }
.hl-fold[open] > summary .chev, .hl-raw[open] > summary .chev { rotate: 180deg; }
.hl-fold-body { border-top: 1px solid var(--row); margin-inline: calc(-1 * var(--card-pad-x)); padding-inline: var(--card-pad-x); }
.hl-fold-body .hl-rows { margin-inline: 0; }
.hl-fold-body .hl-served { padding-block: var(--sp-12); }
.hl-fold-body > .note { padding-block: var(--sp-12); }
.hl-people { padding-block: var(--sp-12); }
.hl-people .share-bar { margin-bottom: var(--sp-10); }
.hl-raw-head { border-top: 1px solid var(--row); color: var(--muted); font-size: var(--text-meta); }
.hl-string { min-width: 0; font-family: ui-monospace, SFMono-Regular, Consolas, monospace; font-size: var(--text-meta); overflow-wrap: anywhere; }
.hl-trunc { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
/* A user agent is one line across the card (.hl-trunc), cut at its end with the whole text as its tooltip; a phone wraps it. */
.hl-mono { font-family: ui-monospace, SFMono-Regular, Consolas, monospace; font-size: var(--text-meta); }
.hl-wrow > span:not(:first-child) { text-align: right; white-space: nowrap; }
.hl-cap > span { white-space: nowrap; }
/* The Path head is cut like the paths under it, so wide figures never push it out of its column. */
.hl-cap > span:first-child { overflow: hidden; text-overflow: ellipsis; }
/* A column head is one line that sizes its column: in words from 700 px, in one short word below, where the words stay for screen readers. */
.hl-cap .hl-short { display: none; }
@media (max-width: 699px) {
  .hl-cap .hl-long { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
  .hl-cap .hl-short { display: inline; }
  .hl-rows:has(> .hl-wrow) { grid-template-columns: minmax(0, 1fr) repeat(4, minmax(40px, auto)); column-gap: var(--sp-6); }
  .hl-wrow { gap: var(--sp-6); }
}
@media (max-width: 699px) {
  .hl-trunc.hl-mono { white-space: normal; overflow-wrap: anywhere; }
  /* The phone board lists 6 pages; the two lists keep their 6 rows and their "Show N more" row. */
  .traffic-lists #top-pages > :nth-child(n+8) { display: none; }
  /* R243: the right side of a head is context and goes; the All link, the busiest stretch and a chart's readout stay. */
  .card-head .aside:not(.chart-readout, .busiest, :has(.all-link)) { display: none; }
  /* A footer with its row of links stacks; the overview keeps its sentence and one link on a line (frame M1). */
  /* R157: below 700 px the four measures form two rows of two, the change under the figure, and the chart is lower. */
  .measures { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  a.measure { padding: var(--sp-12) var(--sp-16) calc(var(--sp-12) - 3px); /* allow: the 3px bottom border is part of the 12 px */ }
  .measures li:nth-child(odd) a.measure { border-right: 1px solid var(--row); }
  .measures li:nth-child(n+3) a.measure { border-top: 1px solid var(--row); }
  .m-line { flex-direction: column; align-items: flex-start; }
  .m-value, .m-value + .mark-incomplete { font-size: var(--text-figure); }
  .measure-body { gap: var(--sp-8); padding: var(--sp-12) var(--sp-16) var(--sp-14); }
  .measure-head { flex-wrap: nowrap; gap: var(--sp-8); min-height: 18px; }
  .measure-card .chart-readout, .path-readout { gap: 0 var(--sp-6); font-size: var(--text-meta); }
  .r-sw, .grains:not(.ctype) { display: none; }
  /* R307, R143: on a phone the chart type control stays, beside the readout, at 44 px targets; Per day / Per hour still goes. */
  .measure-card .chart-readout, .path-readout { flex: 1 1 auto; min-width: 0; }
  .grains.ctype { flex: none; margin: 0; }
  .grains.ctype a { min-width: var(--target); min-height: var(--target); }
  .m-vs { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
  .measure-card .chart-readout, .path-readout { display: block; }
  .r-day, .r-cur, .r-prev { display: inline; }
  .r-cur::before, .r-prev::before { content: "\\00B7"; margin: 0 var(--sp-6); }
  /* "vs" never ends a line without its figure. */
  .r-prev { font-size: var(--text-meta); white-space: nowrap; }
  .measure-card .plot > svg { height: 180px; }
  /* R84, R104: on a phone the served peak line keeps two lines, so its marks are never cut. */
  section .chart-readout { height: 40px; white-space: normal; }
  /* R111: a list or a figures table with more than two figure columns stacks the extra figures under its label. */
  .tablebox table:has(td:nth-child(4)), .tablebox table:has(td:nth-child(4)) tbody { display: block; }
  .tablebox table:has(td:nth-child(4)) thead { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }
  .tablebox table:has(td:nth-child(4)) tr { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 0 var(--sp-12); padding: var(--sp-4) 0; border-bottom: 1px solid var(--row); }
  .tablebox table:has(td:nth-child(4)) th[scope="row"], .tablebox table:has(td:nth-child(4)) td { padding: var(--sp-2) var(--sp-8); border: 0; text-align: left; }
  .tablebox table:has(td:nth-child(4)) th[scope="row"] { grid-column: 1 / -1; }
  .tablebox table:has(td:nth-child(4)) td::before { content: attr(data-label); display: block; color: var(--muted); font-size: var(--text-axis); }
}
@media (min-width: 700px) {
  :root { --gutter: var(--sp-20); }
  .totals { display: flex; width: auto; gap: var(--sp-32); }
  .total { padding: 0; background: none; border: 0; border-radius: 0; }
  .t-line { flex-direction: row; align-items: baseline; gap: var(--sp-8); }
  .totals .t-figure { font-size: var(--text-key); }
  .banner { display: flex; flex-wrap: wrap; align-items: center; gap: var(--sp-8) var(--sp-12); }
  .banner .state { width: 8px; height: 8px; margin-top: 0; }
  .look-body { display: contents; }
  .look-open { display: inline; margin-left: auto; color: var(--muted); font-size: var(--text-meta); }
  .look-title::after { content: ""; }
  .look-site::after { content: ": "; }
  .look-title { margin-right: 0; }
  .mover-row { grid-template-areas: none; gap: var(--sp-12); padding-block: var(--sp-6); }
  .mover-row .c-path { display: flex; flex-direction: column; min-width: 0; }
  .mover-row .c-path .trunc, .mover-row .c-site, .mover-row .c-views, .mover-row .c-change { grid-area: auto; }
  .checks { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  input { width: auto; }
}
@media (min-width: 1000px) {
  .chart-card .legend { min-height: 24px; }
}
/* R278: the Pages tab: a ranked list of links on a four-column grid, the share of the site the bar behind the name. */
.page-head, .path-head { display: flex; flex-wrap: wrap; align-items: flex-end; justify-content: space-between; gap: var(--sp-12) var(--sp-16); margin-bottom: var(--sp-16); }
/* The title sits on the first line of the figures, not under them. */
.path-head { align-items: baseline; }
/* The path view follows the dates line closely: no second 32 px above its back link. */
main > section:has(> .back) { margin-top: var(--sp-12); }
.page-title { display: flex; flex-direction: column; gap: var(--sp-2); }
.page-title h2, h2.page-name { font-size: var(--text-figure); }
.page-title .unit { margin-left: var(--sp-4); color: var(--muted); font-size: var(--text-body); font-weight: var(--weight-regular); }
.page-title .meta { margin: 0; color: var(--muted); font-size: var(--text-meta); }
.page-tools { display: flex; flex-wrap: wrap; align-items: center; gap: var(--sp-8); }
.field { display: flex; align-items: center; gap: var(--sp-8); min-height: var(--target); padding: 0 var(--sp-12); background: var(--card); border: 1px solid var(--line); border-radius: var(--radius-control); }
/* The text box runs under the icon and the padding to the field's edges, so a tap anywhere on the field focuses it; its own padding keeps the text where it was (sp-14 is the icon's width). */
.field svg { position: relative; flex: none; color: var(--muted); pointer-events: none; }
.field input { box-sizing: content-box; align-self: stretch; width: 180px; min-width: 0; min-height: 0; margin: 0 calc(-1 * var(--sp-12)) 0 calc(-1 * (var(--sp-12) + var(--sp-14) + var(--sp-8))); padding: 0 var(--sp-12) 0 calc(var(--sp-12) + var(--sp-14) + var(--sp-8)); background: transparent; border: 0; border-radius: 0; outline: 0; }
.field input::placeholder { color: var(--muted); opacity: 1; }
.field:focus-within { outline: 2px solid var(--accent); outline-offset: 2px; }
.segmented { display: flex; }
.card.pages { display: grid; grid-template-columns: minmax(0, 1fr) auto minmax(64px, auto); column-gap: var(--sp-12); }
.card.pages > :not(.page-cap):not(.page-rows) { grid-column: 1 / -1; }
.page-rows { display: grid; grid-template-columns: subgrid; grid-column: 1 / -1; margin: 0; padding: 0; list-style: none; }
.page-rows > li { display: grid; grid-template-columns: subgrid; grid-column: 1 / -1; }
.page-rows > li[hidden], .sites > li[hidden] { display: none; }
/* The bar behind a name starts in the card's padding, the text where the column head is. */
.page-row .share-name { margin-left: calc(-1 * var(--sp-10)); }
.page-row .share-name .trunc { padding-left: var(--sp-10); }
.marks { display: block; color: var(--muted); font-size: var(--text-axis); font-weight: var(--weight-regular); white-space: nowrap; }
.page-cap > span { white-space: nowrap; }
.page-cap .c-views, .page-cap .c-change { text-align: right; }
.more-row { display: flex; color: var(--muted); cursor: pointer; }
@media (hover: hover) { .more-row:hover { background: var(--hover); } }
.more-toggle:focus-visible ~ .more-row { outline: 2px solid var(--accent); outline-offset: -2px; }
.more-row .when-open, .more-toggle:checked ~ .more-row .when-closed { display: none; }
.more-toggle:checked ~ .more-row .when-open { display: inline; }
.chev { flex: none; margin-left: var(--sp-8); fill: none; stroke: currentColor; stroke-width: 1.5px; stroke-linecap: round; stroke-linejoin: round; }
.more-toggle:checked ~ .more-row .chev, .more-row.open .chev { rotate: 180deg; }
a.more-row:focus-visible { outline: 2px solid var(--accent); outline-offset: -2px; }
form.field { margin: 0; }
a.site-row:focus-visible, a.mover-row:focus-visible, a.top-row:focus-visible, a.page-row:focus-visible { outline-offset: -2px; }
.no-match { margin: 0; padding: var(--sp-12) 0; border-top: 1px solid var(--row); color: var(--muted); }
.no-match[hidden] { display: none; }
/* R121, R122: one page: its figures and 240 px daily bars; a bar is drawn larger than seen, its stroke in the card colour showing as the 4 px gap and the corners. */
.back { min-height: var(--target); color: var(--muted); font-size: var(--text-body); text-decoration: none; }
.path-head { margin: var(--sp-4) 0 var(--sp-16); }
h2.page-name { overflow-wrap: anywhere; }
.path-figures { display: flex; flex-wrap: wrap; gap: var(--sp-32); }
.path-figure { display: flex; flex-direction: column; gap: var(--sp-2); }
.figure-line { display: flex; flex-wrap: wrap; align-items: baseline; gap: 0 var(--sp-8); }
.big { font-size: var(--text-key); font-weight: var(--weight-strong); }
.small { font-size: var(--text-axis); }
.path-card { display: flex; flex-direction: column; gap: var(--sp-10); }
/* The one-page readout is the Traffic chart's: the same parts, swatches and weights (R160, R279). */
.path-readout { min-height: 22px; }
.path-plot { display: grid; grid-template-columns: auto minmax(0, 1fr); gap: var(--sp-4) var(--sp-8); padding-top: var(--sp-8); }
.day-plot { position: relative; border-bottom: 1px solid var(--ctl); grid-column: 2; grid-row: 1; }
/* R318: the one-page chart's peak ring and tag lie over the bars in percent of the plot and take no pointer. */
.day-plot > svg.peak-mark { position: absolute; inset: 0 0 auto 0; width: 100%; height: 240px; overflow: visible; pointer-events: none; }
.path-plot .path-axis { grid-column: 2; grid-row: 2; }
.day-bars .pv-grid { stroke: var(--row); stroke-width: 1px; }
svg.day-bars:is([role="img"], [role="group"]) { display: block; width: 100%; max-width: none; height: 240px; overflow: hidden; }
.day-bars .pv-bar { fill: var(--bar); stroke: var(--card); stroke-width: 4px; }
.day-bars .slot.on .pv-bar { fill: var(--barread); }
.day-bars .pv-line { pointer-events: none; }
.day-bars .pv-line .area { fill: var(--share); stroke: none; }
.day-bars .pv-line .ln { fill: none; stroke: var(--accent); stroke-width: 2px; stroke-linejoin: round; stroke-linecap: round; vector-effect: non-scaling-stroke; }
.day-bars .pv-line .ln.partial { stroke-dasharray: 2 4; }
.day-bars .pv-box { fill: var(--ctl); stroke: var(--card); stroke-width: 4px; }
.day-bars .pv-box-in { fill: color-mix(in srgb, var(--ctl) 25%, var(--card)); stroke: var(--card); stroke-width: 6px; }
.day-bars .hit { fill: none; pointer-events: all; }
/* R279: the preceding range is a dashed line over the bars; a day not collected yet is a dotted box. */
.day-bars .pv-before { pointer-events: none; }
.day-bars .pv-before path.then.dot { stroke-width: 3px; stroke-dasharray: none; stroke-linecap: round; }
.day-bars .pv-before path { fill: none; stroke: var(--previous); stroke-width: 1.5px; stroke-dasharray: 5 5; vector-effect: non-scaling-stroke; }
.day-bars .pv-wait rect { x: var(--sp-2); y: var(--sp-2); width: calc(100% - var(--sp-4)); height: calc(100% - var(--sp-2)); rx: var(--radius-inner); fill: none; stroke: var(--muted); stroke-width: 1px; stroke-dasharray: 1 3; }
.path-axis { display: flex; justify-content: space-between; color: var(--muted); font-size: var(--text-axis); }
.path-legend { display: flex; flex-wrap: wrap; gap: var(--sp-6) var(--sp-16); margin: 0; color: var(--muted); font-size: var(--text-meta); }
.key { display: inline-flex; align-items: center; gap: var(--sp-6); }
.swatch { flex: none; width: 10px; height: 10px; border-radius: var(--radius-mark); }
.swatch.pv-bar { background: var(--bar); }
.swatch.pv-box { background: color-mix(in srgb, var(--ctl) 25%, var(--card)); border: 1px solid var(--ctl); border-radius: var(--radius-mark); }
.path-note { margin: var(--sp-16) 0 0; }
@media (max-width: 699px) {
  .page-tools { flex-direction: column; align-items: stretch; width: 100%; }
  .page-tools .field { width: 100%; }
  .page-tools .field input { flex: 1; width: auto; }
  .page-tools .segmented a { flex: 1; justify-content: center; min-height: var(--target); }
}
/* R313: from 700 px every figure or change column is at least 96 px and sized to its content beyond that, 16 px between columns; the rows keep the same gap so they sit on the list's tracks. */
@media (min-width: 700px) {
  .sites, .card.pages, .card:has(> .top-row), .movers, .card:has(> .share-row) { grid-template-columns: minmax(0, 1fr) minmax(96px, auto) minmax(96px, auto); column-gap: var(--sp-16); }
  .hl-rows { grid-template-columns: minmax(0, 1fr) minmax(96px, auto); column-gap: var(--sp-16); }
  .hl-rows:has(> .hl-wrow) { grid-template-columns: minmax(0, 1fr) repeat(4, minmax(96px, auto)); }
  .sites > .site-head { display: grid; align-items: center; gap: var(--sp-16); }
  ${ROWS} { gap: var(--sp-16); }
}
/* The collection status page: one column of cards in the board's column, each fact and row on the same grid as the board. */
.status-header .where { color: var(--muted); }
.status { display: flex; flex-direction: column; gap: var(--card-gap); }
.status-lead { display: flex; flex-direction: column; gap: var(--sp-2); }
.status-lead h1 { display: flex; align-items: center; gap: var(--sp-10); }
.status-lead h1 .state { width: 12px; height: 12px; }
.status-lead p, .status .meta { margin: 0; color: var(--muted); }
.status .notice-body { flex: 1 1 0; min-width: 0; }
/* Below 700 px the facts sit two by two, as the overview's figures do. */
@media (max-width: 699px) { .status dl.facts { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
/* A notice has a title line and a sentence under it: the dot keeps to the title line at every width. */
.status .banner.notice { align-items: flex-start; }
.status .banner.notice .state { margin-top: var(--sp-6); }
.status .notice-title, .status .notice p { display: block; margin: 0; }
.status .facts { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 170px), 1fr)); gap: var(--sp-12); margin: 0; font-size: var(--text-body); }
.status .facts > div { display: flex; flex-direction: column; gap: var(--sp-2); }
.status .facts dt { margin: 0; color: var(--muted); font-size: var(--text-meta); }
.status .facts dd { margin: 0; }
.status .facts .big { font-size: var(--text-figure); font-weight: var(--weight-strong); }
.status .facts .note { color: var(--muted); }
/* The title may wrap on a phone: the row keeps its padding, the dot and "Show each" keep to the first line. */
.status summary { align-items: flex-start; gap: var(--sp-10); padding-block: var(--sp-12); list-style: none; border-top: 0; color: var(--text); }
.status summary > .state { margin-top: var(--sp-6); }
.status summary::-webkit-details-marker { display: none; }
.status summary:focus-visible { outline: 2px solid var(--accent); outline-offset: -2px; }
.status summary .more { display: inline-flex; flex: none; align-items: center; margin-left: auto; color: var(--muted); white-space: nowrap; }
.status details[open] > summary .chev { rotate: 180deg; }
.status .rows { margin: 0; padding: 0; list-style: none; }
.status .rows li { display: grid; gap: var(--sp-4) var(--sp-12); padding-block: var(--sp-8); }
.status .rows .quiet { color: var(--muted); }
.status .kinds li { grid-template-columns: minmax(0, 1fr) auto; grid-template-areas: "name name" "grain last"; }
.status .kinds .name { grid-area: name; }
.status .kinds .grain { grid-area: grain; }
.status .kinds .when { grid-area: last; text-align: right; }
.status .failures li { grid-template-columns: minmax(0, 1fr); }
.status .failures .retried { color: var(--muted); }
@media (min-width: 560px) {
  .status .kinds li { grid-template-columns: minmax(0, 1fr) 120px 96px; grid-template-areas: "name grain last"; }
  .status .failures li { grid-template-columns: 170px minmax(0, 1fr) 96px; }
  .status .failures .retried { text-align: right; }
}
/* Motion (R146): short entrances and state changes on transform, opacity and a clip, never looping, none under reduced motion; nothing here moves the layout. */
@media (prefers-reduced-motion: no-preference) {
  @keyframes rise { from { opacity: 0; transform: translateY(var(--sp-4)); } }
  @keyframes fade { from { opacity: 0; } }
  @keyframes grow-y { from { transform: scaleY(0); } }
  @keyframes grow-x { from { transform: scaleX(0); } }
  @keyframes draw { from { clip-path: inset(calc(-1 * var(--sp-4)) 100% calc(-1 * var(--sp-4)) calc(-1 * var(--sp-4))); } to { clip-path: inset(calc(-1 * var(--sp-4))); } }
  .card { animation: rise var(--dur-rise) ease-out backwards; }
  /* A view put in place without a reload does not rise again; only the figures that changed draw in. */
  html.swapped :is(.card, .share-bar > div, .share-name i) { animation: none; }
  .card:nth-child(2) { animation-delay: var(--dur-step); }
  .card:nth-child(3) { animation-delay: calc(2 * var(--dur-step)); }
  .card:nth-child(n+4) { animation-delay: calc(3 * var(--dur-step)); }
  .measure-chart path.now { animation: draw var(--dur-draw) ease-out backwards; }
  .measure-chart path.soft { animation: fade var(--dur-draw) ease-out backwards; }
  .bar, rect.pv-bar { transform-box: fill-box; transform-origin: bottom; animation: grow-y var(--dur-grow) ease-out backwards; }
  .share-bar > div, .share-name i { transform-origin: left; animation: grow-x var(--dur-grow) ease-out backwards; }
  details[open] > :not(summary) { animation: rise var(--dur-pop) ease-out; }
  .reading { animation: fade var(--dur-fade) ease-out; }
  .presets a, .segmented a, .grains a { transition: background-color var(--dur-fade) ease-out; }
  nav[aria-label="Tabs"] a { transition: background-color var(--dur-fade) ease-out; }
}
/* R365: each control is in the page once at each width; the copy not in use is display: none, so assistive technology does not find it either. */
@media (max-width: 699px) { .wide, nav[aria-label="Tabs"] { display: none !important; } }
@media (min-width: 700px) { .narrow { display: none !important; } }
@media (max-width: 1023px) { nav.in-head { display: none; } }
@media (min-width: 700px) { nav.in-row { max-width: 560px; } }
@media (min-width: 1024px) { nav.in-row { display: none; } }
@media (prefers-reduced-motion: reduce) {
  *, *::before, *::after { transition: none !important; }
}
`;

/**
 * R332: how many history steps the back link of the one-page view goes back, 0 when it is followed.
 * With the Navigation API (it lists only entries of this origin) it walks back from this entry past
 * the entries that are this same one-page view (same path, same page; a theme switch or a range
 * change adds such entries) and counts the steps to the first other entry, when that is a page of
 * this site. Without the API the link is followed: the pages send no referrer, so nothing else can
 * tell. It only chooses between a traversal and the link; it never makes an address.
 */
export const BACK_RULE = `const backSteps = (nav, origin) => {
  if (!nav || !nav.currentEntry || typeof nav.entries !== "function") return 0;
  const here = nav.currentEntry.index;
  if (typeof here !== "number" || here < 1) return 0;
  const entries = nav.entries();
  const read = (entry) => {
    try {
      return new URL(entry && entry.url);
    } catch (error) {
      return null;
    }
  };
  const now = read(entries[here]);
  for (let i = here - 1; i >= 0; i--) {
    const url = read(entries[i]);
    if (!url || url.origin !== origin || !url.pathname.startsWith("/")) return 0;
    const same = now && url.pathname === now.pathname && url.searchParams.get("page") === now.searchParams.get("page");
    if (!same) return here - i;
  }
  return 0;
};
const goesBack = (nav, origin) => backSteps(nav, origin) > 0;`;

/**
 * R83, R85, R86, R105: the one script. It computes no figure, and the only request it sends is for a
 * page of this origin that a link or a form names, the page the browser would load anyway. What it shows is
 * text already in the page (a table row) and heights the server wrote as data attributes; it counts
 * and compares only positions, rows and typed text. Styling is by classes and the `hidden` and
 * `display` attributes, and a class that names where the reading goes.
 */
export const SCRIPT = `${BACK_RULE}
const text = (node) => node.textContent.trim();

/* WCAG 4.1.2: a chart the keys read is no longer a still image: it is a chart group that names its keys. */
const operable = (svg) => {
  svg.tabIndex = 0;
  svg.setAttribute("role", "group");
  svg.setAttribute("aria-roledescription", "chart");
  svg.setAttribute("aria-keyshortcuts", "ArrowLeft ArrowRight Escape");
};

/* What the script does on a page; it runs again on each page put in place without a reload. */
/* R366: closing a menu; with focus true the focus goes back to its button. */
const closeMenu = (menu, focus) => {
  if (!menu) return;
  menu.open = false;
  const summary = menu.querySelector("summary");
  if (focus && summary) summary.focus();
};

/* The short message at the bottom that confirms a share; one at a time, gone after a few seconds. */
let said = null;
const say = (words) => {
  if (said) said.remove();
  const toast = document.createElement("p");
  toast.className = "toast band";
  toast.setAttribute("role", "status");
  document.body.append(toast);
  said = toast;
  /* Written after it is in the page, so a screen reader announces it. */
  setTimeout(() => { toast.textContent = words; }, 50);
  setTimeout(() => { toast.remove(); if (said === toast) said = null; }, 2600);
};

const setup = () => {
  for (const svg of document.querySelectorAll("svg[data-plot-left]")) {
    const card = svg.closest(".chart-card");
    const plot = svg.closest(".plot");
    const reading = plot && plot.querySelector(".reading");
    const guide = svg.querySelector(".guide");
    const rows = card ? card.querySelectorAll("tbody tr") : [];
    if (!guide || rows.length === 0) continue;
    const heads = Array.from(card.querySelectorAll("thead th"));
    /* Heads marked data-read are the columns the readout names, in table order; with none marked, all are read. */
    const marked = heads.some((head) => head.dataset.read !== undefined);
    const left = +svg.dataset.plotLeft;
    const width = +svg.dataset.plotWidth;
    const last = rows.length - 1;
    /* R105: the circles the server drew, one per series, each with the height of its series at every bucket. */
    const readout = card.querySelector(".chart-readout");
    /* The readout as served, kept as nodes and put back as nodes. */
    const served = readout ? Array.from(readout.childNodes).map((node) => node.cloneNode(true)) : [];
    const marks = Array.from((plot || svg).querySelectorAll(".read")).map((mark) => ({ mark, ys: mark.dataset.y.split(" ") }));
    /* The bars of the Traffic chart: the one read is marked. */
    const bars = plot ? Array.from(plot.querySelectorAll("rect.bar[data-i]")) : [];
    let at = -1;
    const read = (row) => {
      const cells = row.querySelectorAll("td");
      const parts = [];
      cells.forEach((cell, i) => {
        const named = heads[i + 1].dataset.read;
        if (marked && named === undefined) return;
        const name = named !== undefined ? named : cells.length > 1 ? text(heads[i + 1]) : "";
        parts.push(name === "" ? text(cell) : name + " " + text(cell));
      });
      /* A bucket with no figures reads one state in every column: say it once. */
      const states = Array.from(row.querySelectorAll("td")).filter((cell, i) => !marked || heads[i + 1].dataset.read !== undefined).map(text);
      const once = states.length > 1 && states.every((state) => state === states[0]);
      return text(row.querySelector("th")) + ": " + (once ? states[0] : parts.join(", "));
    };
    const show = (i) => {
      at = i;
      const x = left + ((i + 0.5) * width) / rows.length;
      if (readout) {
        /* R160: a card whose readout has its parts (bucket, figure, and "vs" the figure before when there is a preceding range) is written part by part, from the row's own text. */
        const name = readout.querySelector(".r-name");
        const now = readout.querySelector(".r-cur .r-val");
        const before = readout.querySelector(".r-prev .r-val");
        if (name && now && rows[i].dataset.now !== undefined) {
          const tag = readout.querySelector(".r-tag");
          if (tag) tag.hidden = true;
          name.textContent = text(rows[i].querySelector("th"));
          now.textContent = rows[i].dataset.now;
          if (before) before.textContent = rows[i].dataset.before;
        } else readout.textContent = read(rows[i]);
      }
      guide.setAttribute("x1", x);
      guide.setAttribute("x2", x);
      guide.setAttribute("display", "inline");
      for (const bar of bars) bar.classList.toggle("on", +bar.dataset.i === i);
      for (const { mark, ys } of marks) {
        if (ys[i] === undefined || ys[i] === "-") {
          mark.setAttribute("display", "none");
          continue;
        }
        /* A mark in percent of the plot (data-pct) is placed by its share of the plot, not in viewBox units. */
        const pct = mark.dataset.pct !== undefined;
        mark.setAttribute("cx", pct ? ((i + 0.5) * 100) / rows.length + "%" : x);
        mark.setAttribute("cy", pct ? ys[i] + "%" : ys[i]);
        mark.setAttribute("display", "inline");
      }
      if (!reading) return;
      /* The reading is the row's own text. The class names the bucket's place in the plot in steps of 2 percent: the style sheet puts the reading after the bucket in the left half and before it in the right half, inside the plot. */
      reading.textContent = read(rows[i]);
      /* Rounded up in the left half, down in the right: minus the floor of the minus rounds up. */
      const half = ((i + 0.5) * 50) / rows.length;
      reading.className = "reading " + (half < 25 ? "after-" + -Math.floor(-half) * 2 : "before-" + Math.floor(half) * 2);
      reading.hidden = false;
    };
    const restore = () => {
      at = -1;
      if (readout) readout.replaceChildren(...served.map((node) => node.cloneNode(true)));
      guide.setAttribute("display", "none");
      for (const bar of bars) bar.classList.remove("on");
      for (const { mark } of marks) mark.setAttribute("display", "none");
      if (reading) reading.hidden = true;
    };
    const point = (event) => {
      const box = svg.getBoundingClientRect();
      const inside = ((event.clientX - box.left) * svg.viewBox.baseVal.width) / box.width - left;
      if (!(inside >= 0 && inside < width)) return;
      /* A move within the bucket already read changes nothing, so the live readout is not written again. */
      const i = Math.floor((inside * rows.length) / width);
      if (i !== at) show(i);
    };
    operable(svg);
    svg.addEventListener("pointerdown", point);
    svg.addEventListener("pointermove", point);
    svg.addEventListener("pointerleave", (event) => {
      if (event.pointerType === "mouse") restore();
    });
    svg.addEventListener("keydown", (event) => {
      if (event.key === "Escape") restore();
      else if (event.key === "ArrowRight") show(at < 0 ? 0 : Math.min(at + 1, last));
      else if (event.key === "ArrowLeft") show(at < 0 ? last : Math.max(at - 1, 0));
      else return;
      event.preventDefault();
    });
  }

  /* R287: the filter is a form the server answers. Here it is sent as the text is typed; the
     navigation below puts the answer's list in place of this one. The list is busy until then. */
  for (const form of document.querySelectorAll("form[data-filter]")) {
    const input = form.querySelector('input[type="search"]');
    const section = form.closest("section");
    if (!input || !section || typeof form.requestSubmit !== "function") continue;
    let timer = 0;
    input.addEventListener("input", () => {
      const card = section.querySelector("[data-pages]");
      if (card) card.setAttribute("aria-busy", "true");
      clearTimeout(timer);
      timer = setTimeout(() => form.requestSubmit(), 120);
    });
  }

  for (const card of document.querySelectorAll("[data-bars]")) {
    const readout = card.querySelector(".path-readout");
    const slots = Array.from(card.querySelectorAll(".slot"));
    const svg = card.querySelector("svg.day-bars");
    if (!readout || slots.length === 0 || !svg) continue;
    const served = Array.from(readout.childNodes).map((node) => node.cloneNode(true));
    const servedAt = slots.findIndex((slot) => slot.classList.contains("on"));
    let at = servedAt;
    /* The bucket the pointer or the keys last read; none after a restore, so the served bucket can be read again. */
    let shown = -1;
    /* R294: the guide line and the dots the server drew, moved to the bucket read as on the main charts. */
    const guide = svg.querySelector(".guide");
    const dots = Array.from(svg.querySelectorAll(".read")).map((mark) => ({ mark, ys: mark.dataset.y.split(" ") }));
    const mark = (i) => {
      const x = ((i + 0.5) * 100) / slots.length + "%";
      if (guide) {
        guide.setAttribute("x1", x);
        guide.setAttribute("x2", x);
        guide.setAttribute("display", "inline");
      }
      for (const { mark: dot, ys } of dots) {
        if (ys[i] === undefined || ys[i] === "-") {
          dot.setAttribute("display", "none");
          continue;
        }
        dot.setAttribute("cx", x);
        dot.setAttribute("cy", ys[i] + "%");
        dot.setAttribute("display", "inline");
      }
    };
    const unmark = () => {
      if (guide) guide.setAttribute("display", "none");
      for (const { mark: dot } of dots) dot.setAttribute("display", "none");
    };
    const show = (i) => {
      mark(i);
      slots.forEach((slot, k) => slot.classList.toggle("on", k === i));
      /* The served parts (day, figure with its swatch, "vs" with its swatch) are kept and their text set, as on the Traffic chart. */
      readout.replaceChildren(...served.map((node) => node.cloneNode(true)));
      const name = readout.querySelector(".r-name");
      const now = readout.querySelector(".r-cur .r-val");
      const before = readout.querySelector(".r-prev .r-val");
      if (name) name.textContent = slots[i].dataset.day;
      if (now) now.textContent = slots[i].dataset.text;
      if (before) before.textContent = slots[i].dataset.before ?? "";
      at = i;
      shown = i;
    };
    const restore = () => {
      unmark();
      slots.forEach((slot, k) => slot.classList.toggle("on", k === servedAt));
      readout.replaceChildren(...served.map((node) => node.cloneNode(true)));
      at = servedAt;
      shown = -1;
    };
    /* R237: a finger sliding across the bars follows them, as on the main charts; a mouse moving over them too. */
    const follow = (event) => {
      const hits = Array.from(svg.querySelectorAll(".hit"));
      const i = hits.findIndex((hit) => {
        const box = hit.getBoundingClientRect();
        return event.clientX >= box.left && event.clientX <= box.right;
      });
      if (i >= 0 && i < slots.length && i !== shown) show(i);
    };
    svg.addEventListener("pointerdown", follow);
    svg.addEventListener("pointermove", follow);
    svg.addEventListener("pointerleave", (event) => {
      if (event.pointerType === "mouse") restore();
    });
    operable(svg);
    svg.addEventListener("keydown", (event) => {
      if (event.key === "Escape") restore();
      else if (event.key === "ArrowRight") show(at < 0 ? 0 : Math.min(at + 1, slots.length - 1));
      else if (event.key === "ArrowLeft") show(at < 0 ? slots.length - 1 : Math.max(at - 1, 0));
      else return;
      event.preventDefault();
    });
  }

  for (const select of document.querySelectorAll("form.switcher select")) {
    const form = select.form;
    if (typeof form.requestSubmit !== "function") continue;
    for (const button of form.querySelectorAll("button")) button.hidden = true;
    /* WCAG 3.2.2: a pick with the pointer goes at once; arrow keys only move through the sites, and
       Enter or leaving the field sends the one chosen. */
    const served = select.value;
    let keyed = false;
    select.addEventListener("pointerdown", () => { keyed = false; });
    select.addEventListener("keydown", (event) => {
      if (event.key !== "Enter") { keyed = true; return; }
      event.preventDefault();
      if (select.value !== served) form.requestSubmit();
    });
    select.addEventListener("change", () => { if (!keyed) form.requestSubmit(); });
    select.addEventListener("blur", () => { if (keyed && select.value !== served) form.requestSubmit(); });
  }

  /* R332: the back link returns to the page the view was opened from, past entries of this same view, when that was a page of this site; otherwise, and with a modifier, it is followed. */
  for (const back of document.querySelectorAll("a.back")) {
    back.addEventListener("click", (event) => {
      if (event.defaultPrevented || event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
      const nav = typeof navigation === "object" ? navigation : null;
      const steps = backSteps(nav, new URL(back.href).origin);
      if (steps < 1) return;
      event.preventDefault();
      history.go(-steps);
    });
  }

  /* R366, the look doc, Header: Copy link copies the address of the page, Download CSV is followed as the link it is; each is confirmed by a short message at the bottom and closes the menu. When the copy is refused the link is followed. */
  for (const copy of document.querySelectorAll("details.menu a.copy")) {
    copy.addEventListener("click", (event) => {
      const field = document.createElement("input");
      field.className = "visually-hidden";
      field.readOnly = true;
      field.value = new URL(copy.getAttribute("href"), document.baseURI).href;
      document.body.append(field);
      field.select();
      const copied = document.execCommand("copy");
      field.remove();
      if (!copied) return;
      event.preventDefault();
      closeMenu(copy.closest("details.menu"), true);
      say("Link copied");
    });
  }
  for (const csv of document.querySelectorAll("details.menu a.csv")) {
    csv.addEventListener("click", () => {
      closeMenu(csv.closest("details.menu"), true);
      say("Downloading the CSV");
    });
  }
};
setup();

/* R366: an open menu closes on a tap outside it, and on Escape, which gives the focus back to its button. */
document.addEventListener("pointerdown", (event) => {
  for (const menu of document.querySelectorAll("details.menu[open]")) {
    if (!event.target || !menu.contains(event.target)) closeMenu(menu, false);
  }
});
document.addEventListener("keydown", (event) => {
  if (event.key !== "Escape") return;
  for (const menu of document.querySelectorAll("details.menu[open]")) closeMenu(menu, true);
});

document.addEventListener("keydown", (event) => {
  if (event.repeat || event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
  const where = event.target ?? document.activeElement;
  if (where && (where.isContentEditable || where.closest?.('input, textarea, select, [contenteditable], svg[data-plot-left]'))) return;
  if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
    const step = document.querySelector('nav[aria-label="Range"] a.step.' + (event.key === "ArrowLeft" ? "earlier" : "later"));
    const href = step && step.getAttribute("href");
    if (!href) return;
    event.preventDefault();
    step.click();
    return;
  }
  /* WCAG 2.1.4: a digit is a key anyone may say or brush, so it picks a range only from inside the Range control. */
  if (!/^[1-6]$/.test(event.key) || !where?.closest?.('nav[aria-label="Range"]')) return;
  /* The first six are the copy in the header; the row under the band holds the same addresses. */
  const named = document.querySelectorAll('nav[aria-label="Range"] .presets a');
  const link = named["123456".indexOf(event.key)];
  const href = link && link.getAttribute("href");
  if (!href) return;
  event.preventDefault();
  link.click();
});

/*
 * Moving between views without a reload. Every control stays a link or a form, and without the
 * script each one loads its page as before. With it, a click on a link of this origin, or a form
 * sent with GET, fetches the same page the browser would load and puts its body in place of this
 * one; the address, the title and the root's classes follow it. A file, a click with a modifier, another
 * window, an error or an answer that is not a page loads the page the ordinary way.
 */
if (typeof fetch === "function" && typeof DOMParser === "function" && typeof history === "object") {
  history.scrollRestoration = "manual";
  let pending = null;
  /* R239: focus follows a navigation to the same link only for keyboard users; a tap leaves no ring.
     A click says itself: a click count of 0 (detail 0) is the keyboard or assistive technology.
     The last input is the fallback for a form submit. */
  let lastInput = "pointer";
  document.addEventListener("keydown", () => { lastInput = "keyboard"; }, true);
  document.addEventListener("pointerdown", () => { lastInput = "pointer"; }, true);
  /* The tab and the page a view belongs to: a change within them keeps the reader's place. */
  const view = (url) => url.pathname + " " + (url.searchParams.get("tab") || "") + " " + (url.searchParams.get("page") || "");
  const ours = (url) => url.origin === location.origin && !url.pathname.startsWith("/assets/") && !url.searchParams.has("format");
  /* A part (R287, the filter's list) puts only that element of the answer in place and keeps the reader's place and focus. */
  const go = async (url, push, y, part) => {
    if (pending) pending.abort();
    const control = new AbortController();
    pending = control;
    document.body.setAttribute("aria-busy", "true");
    let response;
    try {
      response = await fetch(url.href, { signal: control.signal, headers: { accept: "text/html" } });
    } catch (error) {
      if (error.name !== "AbortError") location.assign(url.href);
      return;
    }
    if (pending !== control) return;
    pending = null;
    const type = response.headers.get("content-type") || "";
    if (!response.ok || !type.startsWith("text/html")) {
      location.assign(url.href);
      return;
    }
    const page = new DOMParser().parseFromString(await response.text(), "text/html");
    if (pending !== null) return;
    const landed = new URL(response.url || url.href);
    const fresh = part && page.querySelector(part);
    const old = part && document.querySelector(part);
    /* The links around the part carry the text too (R287): the answer differs from this page only
       in them and in the part, so each takes its address from the answer, in order. */
    const around = (root) => Array.from(root.querySelectorAll("a[href]")).filter((link) => !link.closest(part));
    const links = part ? around(document) : [];
    const answered = part ? around(page) : [];
    if (fresh && old && links.length === answered.length) {
      history.replaceState(history.state, "", landed.pathname + landed.search);
      links.forEach((link, i) => link.setAttribute("href", answered[i].getAttribute("href")));
      old.replaceWith(document.adoptNode(fresh));
      document.body.removeAttribute("aria-busy");
      return;
    }
    const keep = view(landed) === view(new URL(location.href));
    const place = scrollY;
    if (push) {
      history.replaceState({ y: scrollY }, "");
      history.pushState({ y: 0 }, "", landed.pathname + landed.search + url.hash);
    }
    for (const script of page.querySelectorAll("script")) script.remove();
    document.title = page.title;
    document.documentElement.className = page.documentElement.className;
    document.documentElement.classList.add("swapped");
    const was = lastInput === "keyboard" && document.activeElement && document.activeElement.getAttribute("href");
    /* The nav the used link sat in: another link to the same address (a range preset and a tab, say) is not the one used. */
    const wasNav = was ? (document.activeElement.closest("nav") || { getAttribute: () => "" }).getAttribute("aria-label") || "" : "";
    const wasKind = was ? document.activeElement.className : "";
    document.body.replaceChildren(...page.body.childNodes);
    document.body.removeAttribute("aria-busy");
    setup();
    scrollTo(0, y !== undefined ? y : keep ? place : 0);
    /* Focus stays on the control that was used when the new page has it; otherwise it goes to the top of the page. */
    const target = landed.pathname + landed.search;
    /* A copy of a control that is not shown at this width (display: none), or a link in a closed menu, cannot take the focus. */
    const shown = (link) => !link.closest("details:not([open])") && (link.checkVisibility ? link.checkVisibility() : link.getClientRects().length > 0);
    const navOf = (link) => (link.closest("nav") || { getAttribute: () => "" }).getAttribute("aria-label") || "";
    const all = was ? Array.from(document.querySelectorAll("a[href]")).filter(shown) : [];
    const sameHref = all.filter((link) => link.getAttribute("href") === target);
    /* A step leads to a page whose own step points further on: focus goes to that step, so Enter again steps again. */
    const sameKind = wasNav && wasKind ? all.find((link) => navOf(link) === wasNav && link.className === wasKind) : undefined;
    const same = sameHref.find((link) => navOf(link) === wasNav) || sameKind || sameHref[0];
    if (same) same.focus({ preventScroll: true });
    else if (!keep || was) {
      const main = document.querySelector("main");
      if (main) {
        main.tabIndex = -1;
        main.focus({ preventScroll: true });
      }
    }
  };
  document.addEventListener("click", (event) => {
    if (event.defaultPrevented || event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    const link = event.target.closest && event.target.closest("a[href]");
    if (!link || link.target || link.hasAttribute("download")) return;
    const url = new URL(link.href);
    if (!ours(url)) return;
    if (url.pathname === location.pathname && url.search === location.search && url.hash !== "") {
      /* A link within the page (the skip link) moves the focus to its target. The browser's own jump would run after the focus and leave it on the body, so the address is set here instead. */
      const target = document.getElementById(decodeURIComponent(url.hash.slice(1)));
      if (target && target.tabIndex === -1) {
        event.preventDefault();
        if (location.hash !== url.hash) history.pushState(null, "", url.href);
        target.focus();
      }
      return;
    }
    event.preventDefault();
    lastInput = event.detail === 0 ? "keyboard" : "pointer";
    go(url, true);
  });
  document.addEventListener("submit", (event) => {
    const form = event.target;
    if (event.defaultPrevented || (form.method || "get").toLowerCase() !== "get") return;
    const url = new URL(form.action || location.href);
    if (!ours(url)) return;
    const params = new URLSearchParams(event.submitter ? new FormData(form, event.submitter) : new FormData(form));
    const filter = form.hasAttribute("data-filter");
    if (filter && (params.get("filter") || "").trim() === "") params.delete("filter");
    url.search = params.toString();
    event.preventDefault();
    if (filter) go(url, false, undefined, "[data-pages]");
    else go(url, true);
  });
  addEventListener("popstate", (event) => go(new URL(location.href), false, event.state && event.state.y));
}

`;
