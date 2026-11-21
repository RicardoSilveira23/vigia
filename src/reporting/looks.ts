// The candidate looks of the design round: one alternative style sheet each, and the switch
// between them. Temporary: once a look is chosen it moves into the main style sheet and this
// module, its routes and the `look` parameter go.
import { html, type SafeHtml } from "./escape";

export const LOOKS = [
  { id: "a", name: "Harbour" },
  { id: "b", name: "Logbook" },
  { id: "c", name: "Dusk" },
] as const;
export type LookId = (typeof LOOKS)[number]["id"];
export const DEFAULT_LOOK: LookId = "a";

export function lookCssPath(id: LookId): string {
  return `/assets/look-${id}.css`;
}

/** The look a request names, or null when it names none: then the default shows and links stay as they are. */
export function requestedLook(params: URLSearchParams): LookId | null {
  const value = params.get("look");
  return LOOKS.find((look) => look.id === value)?.id ?? null;
}

/** Plain links, one per look, that keep the page and its range. The current look is text, not a link. */
export function renderLookSwitch(path: string, rangeQuery: string, current: LookId): SafeHtml {
  const join = rangeQuery === "" ? "?" : "&";
  return html`<nav class="looks" aria-label="Look">
<span>Look</span>
${LOOKS.map((look) =>
  look.id === current
    ? html`<b>${look.name}</b>\n`
    : html`<a href="${path}${rangeQuery}${join}look=${look.id}">${look.name}</a>\n`,
)}</nav>
`;
}

/**
 * Keeps a named look while moving through the pages: every link to a page of this server and the
 * date form carry it. A quote in a stored value is escaped, so only real attributes match.
 */
export function carryLook(body: string, look: LookId): string {
  return body
    .replace(/ href="(\/(?!assets\/)[^"#]*)(#[^"]*)?"/g, (whole, href: string, hash = "") =>
      href.includes("look=")
        ? whole
        : ` href="${href}${href.includes("?") ? "&amp;" : "?"}look=${look}${hash}"`,
    )
    .replace(
      /<form method="get" action="[^"]*">/g,
      (form) => `${form}\n<input type="hidden" name="look" value="${look}">`,
    );
}

const SANS = `system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif`;
const MONO = `ui-monospace, "SF Mono", "Cascadia Mono", "Segoe UI Mono", "Roboto Mono", Menlo, Consolas, monospace`;
const SERIF = `"Iowan Old Style", "Palatino Linotype", Palatino, Charter, Georgia, serif`;

/** What the three share: where things sit and how a chart is drawn. Colours, type and shapes are tokens. */
const COMMON = `
*, *::before, *::after { box-sizing: border-box; }
html { -webkit-text-size-adjust: 100%; text-size-adjust: 100%; }
body { padding: 0; background: var(--bg); color: var(--ink); font: 400 1rem/1.45 var(--font); font-variant-numeric: tabular-nums lining-nums; }
a { color: var(--link); text-underline-offset: 0.15em; }
:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
h1, h2, h3 { font-family: var(--head-font); line-height: 1.2; }

body > header { display: flex; flex-wrap: wrap; align-items: center; gap: 0 1rem; padding: 0.25rem var(--gutter); background: var(--head-bg); color: var(--head-ink); border-bottom: var(--head-rule); }
body > header a, .brand, .looks b, .looks span { display: inline-flex; align-items: center; min-height: 2.75rem; padding: 0 0.625rem; color: inherit; text-decoration: none; }
body > header a:hover { text-decoration: underline; }
body > header nav { display: flex; flex-wrap: wrap; align-items: center; }
.brand { gap: 0.5rem; padding-left: 0; font-weight: 700; letter-spacing: 0.01em; }
.mark { width: 1.25rem; height: 1.25rem; background: var(--mark); -webkit-mask: url(/assets/mark.svg) center / contain no-repeat; mask: url(/assets/mark.svg) center / contain no-repeat; }
.looks { margin-left: auto; font-size: 0.875rem; }
.looks span { padding-left: 0; opacity: 0.7; }
.looks b { font-weight: 700; text-decoration: underline; text-decoration-thickness: 2px; text-underline-offset: 0.3em; }

main { --surface: var(--bg); max-width: 76rem; margin: 0 auto; padding: 1.25rem var(--gutter) 3rem; }
h1 { margin: 0 0 0.25rem; font-size: 1.5rem; }
main > p { margin: 0.125rem 0; font-size: 0.875rem; color: var(--muted); }
main > section ~ p { margin-top: 1.5rem; }
main > section ~ p + p { margin-top: 0.125rem; }

nav[aria-label="Range"] { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); margin: 0.875rem 0 0.5rem; }
nav[aria-label="Range"] a { display: flex; align-items: center; justify-content: center; min-height: 2.75rem; padding: 0 0.875rem; color: var(--ink); font-size: 0.9375rem; text-decoration: none; white-space: nowrap; }
nav[aria-label="Range"] a[aria-current] { font-weight: 700; }
main > form { display: flex; flex-wrap: wrap; align-items: flex-end; gap: 0.5rem 0.75rem; margin: 0.5rem 0; font-size: 0.875rem; color: var(--muted); }
main > form label { display: flex; flex: 1 1 8rem; flex-direction: column; gap: 0.125rem; }
main > form button { flex: 1 1 100%; }
input, button { min-height: 2.75rem; padding: 0 0.625rem; background: var(--card); color: var(--ink); font: inherit; border: 1px solid var(--line-strong); border-radius: var(--ctl-r); }
input { width: 100%; }
button { font-weight: 600; cursor: pointer; }
nav[aria-label="Sections"] { display: flex; flex-wrap: wrap; gap: 0 0.25rem; margin: 0.25rem 0 0 -0.625rem; }
nav[aria-label="Sections"] a { display: inline-flex; align-items: center; min-height: 2.75rem; padding: 0 0.625rem; font-size: 0.9375rem; }

main > section { margin-top: 2rem; }
h2 { margin: 0 0 0.75rem; font-size: 1.1875rem; }
h2 a, main > p a { display: inline-flex; align-items: center; min-height: 2.75rem; }
h2 a { color: inherit; }
main > section > h2:has(a) { margin-bottom: 0.25rem; }
h3 { margin: 1rem 0 0.25rem; font-size: 1rem; }
section p { max-width: 44rem; margin: 0.25rem 0 0.5rem; font-size: 0.875rem; color: var(--muted); }
section section { --surface: var(--card); margin-top: 1rem; padding: 1rem; background: var(--card); border: var(--card-border); border-radius: var(--radius); }
section section h2 { margin-bottom: 0.25rem; font-size: 1rem; }
section section section { margin-top: 1.25rem; padding: 0; border: 0; }

.scroll { max-height: 22rem; overflow: auto; }
table { width: 100%; border-collapse: collapse; font-size: 0.8125rem; }
caption { padding: 0.25rem 0; color: var(--muted); font-size: 0.8125rem; text-align: left; }
th, td { padding: 0.3125rem 0.5rem; border-bottom: 1px solid var(--line); font-weight: 400; text-align: left; vertical-align: baseline; }
td { font-family: var(--num-font); text-align: right; }
tbody th { font-family: var(--num-font); }
thead th + th { text-align: right; }
thead th { position: sticky; top: 0; z-index: 1; background: var(--surface); box-shadow: 0 1px 0 var(--line-strong); color: var(--muted); font-weight: 600; }

.summary { max-height: none; margin: 0 0 1rem; overflow: visible; }
.summary table, .summary tbody { display: block; }
.summary caption, .summary thead { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
.summary tbody { display: grid; grid-template-columns: minmax(0, 1fr); gap: 0.5rem; }
.summary tr { --surface: var(--card); display: grid; grid-template-columns: minmax(0, 1fr) auto; align-content: start; align-items: baseline; gap: 0.25rem 0.75rem; min-height: 6.5rem; padding: 0.75rem 1rem; background: var(--card); border: var(--card-border); border-radius: var(--radius); }
.summary th, .summary td { padding: 0; border: 0; text-align: left; }
.summary th { grid-area: 1 / 1 / 2 / 3; color: var(--muted); font-family: var(--font); font-size: 0.8125rem; font-weight: 500; }
.summary td:nth-child(2) { grid-area: 2 / 1 / 3 / 3; font-size: var(--tile-size); font-weight: var(--tile-weight); line-height: 1.15; letter-spacing: -0.01em; }
.summary td:nth-child(4) { grid-area: 3 / 1; font-size: 0.875rem; font-weight: 600; }
.summary td:nth-child(3) { grid-area: 3 / 2; justify-self: end; color: var(--muted); font-size: 0.8125rem; }
.summary td:nth-child(3)::before { content: "was "; font-family: var(--font); }
.summary tr.nopre td:nth-child(3) { display: none; }
.summary tr.up td:nth-child(4)::before { content: "\\2197\\a0"; }
.summary tr.down td:nth-child(4)::before { content: "\\2198\\a0"; }
.summary tr.flat td:nth-child(4)::before { content: "\\2192\\a0"; }

.card { --surface: var(--card); margin-top: 0.75rem; padding: 0.875rem; background: var(--card); border: var(--card-border); border-radius: var(--radius); }
.card h3 { margin: 0; }
.card .sub { margin: 0.125rem 0 0; }
.card .scroll { height: 11rem; max-height: none; margin-top: 0.5rem; border-top: 1px solid var(--line); }
.card caption { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
.legend { min-height: 1.5rem; margin: 0.5rem 0 0.25rem; color: var(--muted); font-size: 0.8125rem; }
.legend li { display: inline-flex; align-items: center; }
.dot { flex: none; background: var(--bar); }
.dot.s0 { background: var(--s0); } .dot.s1 { background: var(--s1); } .dot.s2 { background: var(--s2); }
.dot.s3 { background: var(--s3); } .dot.s4 { background: var(--s4); } .dot.s5 { background: var(--s5); }
.dot.s6 { background: var(--s6); } .dot.s7 { background: var(--s7); } .dot.s8 { background: var(--s8); }
.dot.c2xx { background: var(--good); }
.dot.c3xx { background: var(--redir); }
.dot.c4xx { background: var(--warn); border-radius: 0; clip-path: polygon(50% 0, 100% 100%, 0 100%); }
.dot.c5xx { background: var(--bad); border-radius: 0; }
.dot.cother { background: var(--other); }
.dot.k-measure { background: var(--bar); }
.dot.k-avg { width: 1.125rem; height: 0; background: none; border-top: 2px dashed var(--avg); border-radius: 0; }
.dot.k-gap { background: var(--gap-fill); border: 1px dashed var(--muted); border-radius: 2px; }
.dot.k-pending { background: none; border: 1px dotted var(--muted); border-radius: 2px; }
.dot.k-estimate { background: color-mix(in srgb, var(--bar) 50%, transparent); border: 1px dotted var(--bar); border-radius: 2px; }
.dot.k-partial { background: color-mix(in srgb, var(--bar) 50%, transparent); border: 1px dashed var(--bar); border-radius: 2px; }
.readout { min-height: 1.5rem; margin: 0; color: var(--muted); font-size: 0.8125rem; }

svg[role="img"] { display: block; width: 100%; max-width: 52rem; height: auto; overflow: visible; }
.card > svg[role="img"] { max-width: none; }
.grid line { stroke: var(--grid); stroke-opacity: 1; }
.axis line { stroke: var(--axis); }
.axis text, text.threshold-label { fill: var(--muted); font-family: var(--num-font); }
.bar { fill: var(--bar); rx: var(--bar-r); }
.bar.estimate { opacity: 1; fill-opacity: 0.5; stroke: var(--bar); stroke-dasharray: 1 2; }
.bar.partial { fill-opacity: 0.5; stroke: var(--bar); stroke-dasharray: 3 2; }
.bar.zero { stroke: var(--muted); }
.gap { fill: var(--gap-fill); stroke: var(--muted); stroke-opacity: 0.7; }
.pending { stroke: var(--muted); stroke-opacity: 0.7; }
.bar.seg { rx: 0; stroke: var(--surface); }
.bar.seg.c2xx { fill: var(--good); fill-opacity: 1; }
.bar.seg.c3xx { fill: var(--redir); fill-opacity: 1; }
.bar.seg.c4xx { fill: var(--warn); fill-opacity: 1; }
.bar.seg.c5xx { fill: var(--bad); fill-opacity: 1; }
.bar.seg.cother { fill: var(--other); fill-opacity: 1; }
.bar.seg.s0 { fill: var(--s0); fill-opacity: 1; } .bar.seg.s1 { fill: var(--s1); fill-opacity: 1; }
.bar.seg.s2 { fill: var(--s2); fill-opacity: 1; } .bar.seg.s3 { fill: var(--s3); fill-opacity: 1; }
.bar.seg.s4 { fill: var(--s4); fill-opacity: 1; } .bar.seg.s5 { fill: var(--s5); fill-opacity: 1; }
.bar.seg.s6 { fill: var(--s6); fill-opacity: 1; } .bar.seg.s7 { fill: var(--s7); fill-opacity: 1; }
.bar.seg.s8 { fill: var(--s8); fill-opacity: 1; }
.bar.seg.partial, .bar.seg.estimate { stroke: var(--ink); }
.avg { stroke: var(--avg); stroke-width: 1.5; stroke-dasharray: 5 4; stroke-linecap: round; }
.threshold { stroke: var(--muted); }

@media (hover: none) {
  .readout { display: none; }
}
@media (max-width: 40rem) {
  .axis text, text.threshold-label { font-size: 16px; }
  .axis text:nth-of-type(2) { transform: translateY(4px); }
}
@media (min-width: 48rem) {
  :root { --gutter: 1.5rem; }
  .summary tbody { grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 0.75rem; }
  .summary tr { min-height: 7rem; padding: 1rem 1.125rem; }
  main > form label { flex: none; flex-direction: row; align-items: center; gap: 0.375rem; }
  main > form button { flex: none; }
  input { width: auto; }
}
@media (min-width: 60rem) {
  nav[aria-label="Range"] { display: inline-grid; grid-template-columns: repeat(6, auto); margin-right: 1rem; vertical-align: middle; }
  main > form { display: inline-flex; align-items: center; vertical-align: middle; }
  .card { display: grid; grid-template-columns: minmax(0, 1fr) 17rem; grid-template-rows: auto auto auto auto 1.5rem; column-gap: 1.5rem; padding: 1.125rem 1.25rem; }
  .card > h3 { grid-area: 1 / 1; }
  .card > .sub { grid-area: 2 / 1; }
  .card > .legend { grid-area: 3 / 1; }
  .card > svg { grid-area: 4 / 1; }
  .card > .readout { grid-area: 5 / 1; }
  .card > .scroll { grid-area: 1 / 2 / -1 / 3; height: auto; margin-top: 0; padding-left: 1rem; contain: size; border-top: 0; border-left: 1px solid var(--line); }
}
`;

/** A: quiet cards on a cool grey ground, one sea-green accent, sans figures, a segmented range control. */
const HARBOUR = `:root { color-scheme: light dark; --font: ${SANS}; --head-font: ${SANS}; --num-font: ${SANS};
  --gutter: 1rem; --radius: 10px; --ctl-r: 8px; --bar-r: 2px; --tile-size: 1.625rem; --tile-weight: 650;
  --bg: #f3f5f7; --card: #ffffff; --ink: #16202a; --muted: #5a6775; --line: #e3e8ec; --line-strong: #c5cdd5;
  --grid: #e9edf0; --axis: #c3cbd3; --link: #0b6a6a; --accent: #0f8a8a; --accent-soft: #dff1f0; --mark: #0f8a8a;
  --head-bg: #ffffff; --head-ink: #16202a; --head-rule: 1px solid #e3e8ec; --card-border: 1px solid #e3e8ec;
  --gap-fill: #eceff2; --bar: #0f8a8a; --avg: #16202a;
  --s0: #0f8a8a; --s1: #3b76d6; --s2: #8a63d2; --s3: #d08a1a; --s4: #d4527c; --s5: #4f9d54; --s6: #2aa3c7; --s7: #a0714e; --s8: #a3acb5;
  --good: #5a9f3c; --redir: #7f96ad; --warn: #d99a1c; --bad: #d4483f; --other: #aab2ba; }
@media (prefers-color-scheme: dark) {
  :root { --bg: #0e1317; --card: #161d23; --ink: #e7ecf0; --muted: #93a0ac; --line: #242d35; --line-strong: #3a4651;
    --grid: #222b33; --axis: #3a4651; --link: #5fd0cb; --accent: #35b8b3; --accent-soft: #143534; --mark: #35b8b3;
    --head-bg: #161d23; --head-ink: #e7ecf0; --head-rule: 1px solid #242d35; --card-border: 1px solid #242d35;
    --gap-fill: #1d252c; --bar: #35b8b3; --avg: #e7ecf0;
    --s0: #35b8b3; --s1: #6a9cf0; --s2: #a98bea; --s3: #e0a63f; --s4: #e77a9d; --s5: #6fbd73; --s6: #52bfe0; --s7: #c29676; --s8: #6c7782;
    --good: #7fbf5f; --redir: #6f859b; --warn: #e3ac3a; --bad: #ea6a60; --other: #5f6973; }
}
${COMMON}
nav[aria-label="Range"] { gap: 1px; overflow: hidden; background: var(--line-strong); border: 1px solid var(--line-strong); border-radius: var(--ctl-r); }
nav[aria-label="Range"] a { background: var(--card); }
nav[aria-label="Range"] a[aria-current] { background: var(--accent-soft); box-shadow: inset 0 -3px 0 var(--accent); }
`;

/** B: no boxes, ink rules, figures in a monospaced face, one blue whose lightness carries the series. */
const LOGBOOK = `:root { color-scheme: light dark; --font: ${SANS}; --head-font: ${SANS}; --num-font: ${MONO};
  --gutter: 1rem; --radius: 0; --ctl-r: 0; --bar-r: 0; --tile-size: 1.5rem; --tile-weight: 600;
  --bg: #ffffff; --card: #ffffff; --ink: #101418; --muted: #5d6570; --line: #e1e5e9; --line-strong: #101418;
  --grid: #e9ecef; --axis: #101418; --link: #1a3fb0; --accent: #1f4fd1; --mark: #101418;
  --head-bg: #ffffff; --head-ink: #101418; --head-rule: 2px solid #101418; --card-border: 0;
  --gap-fill: #eff1f3; --bar: #1f4fd1; --avg: #101418;
  --s0: #12307f; --s1: #1b45b8; --s2: #2f5fdc; --s3: #5580e6; --s4: #7b9dec; --s5: #9fb8f1; --s6: #bfd0f5; --s7: #d6e0f8; --s8: #b5bbc3;
  --good: #c9d3e0; --redir: #9fb0c6; --warn: #d98e04; --bad: #c9302c; --other: #e2e5e9; }
@media (prefers-color-scheme: dark) {
  :root { --bg: #0a0c0f; --card: #0a0c0f; --ink: #eceff2; --muted: #98a1ab; --line: #232830; --line-strong: #eceff2;
    --grid: #1c2127; --axis: #eceff2; --link: #8fb0ff; --accent: #6f97ff; --mark: #eceff2;
    --head-bg: #0a0c0f; --head-ink: #eceff2; --head-rule: 2px solid #eceff2;
    --gap-fill: #171b20; --bar: #6f97ff; --avg: #eceff2;
    --s0: #c7d6ff; --s1: #9db7ff; --s2: #7397ff; --s3: #557de8; --s4: #4264c4; --s5: #334f9e; --s6: #283d79; --s7: #1f2e59; --s8: #5b636d;
    --good: #3a4452; --redir: #56657a; --warn: #e0a030; --bad: #ef5e55; --other: #262c33; }
}
${COMMON}
h1, h2, h3 { letter-spacing: -0.01em; }
nav[aria-label="Range"] { border-bottom: 2px solid var(--ink); }
nav[aria-label="Range"] a { justify-content: flex-start; padding: 0 0.875rem 0 0; }
nav[aria-label="Range"] a[aria-current] { box-shadow: inset 0 -5px 0 var(--ink); }
input, button { border-width: 1px; }
.summary tr, .card, section section { padding-right: 0; padding-left: 0; border-top: 2px solid var(--ink); }
.summary tr { padding-bottom: 0.5rem; }
.summary tbody { column-gap: 2rem; }
.summary td:nth-child(2), .summary td { font-family: var(--num-font); }
@media (min-width: 60rem) {
  .card { grid-template-columns: 17rem minmax(0, 1fr); padding-right: 0; padding-left: 0; }
  .card > h3, .card > .sub, .card > .legend, .card > svg, .card > .readout { grid-column: 2; }
  .card > .scroll { grid-column: 1; padding-right: 1rem; padding-left: 0; border-right: 1px solid var(--line); border-left: 0; }
}
`;

/** C: a dark indigo band for the mark, filled cards without borders, serif headings, heavy figures, pills. */
const DUSK = `:root { color-scheme: light dark; --font: ${SANS}; --head-font: ${SERIF}; --num-font: ${SANS};
  --gutter: 1rem; --radius: 14px; --ctl-r: 999px; --bar-r: 3px; --tile-size: 1.875rem; --tile-weight: 750;
  --bg: #f1f0f7; --card: #ffffff; --ink: #1b1830; --muted: #625f78; --line: #e7e5f0; --line-strong: #cbc8dc;
  --grid: #eceaf4; --axis: #cbc8dc; --link: #4b33b8; --accent: #6a4be0; --on-accent: #ffffff; --mark: #c3b5ff;
  --head-bg: #1b1642; --head-ink: #f2f0fb; --head-rule: 0; --card-border: 0;
  --gap-fill: #eeecf5; --bar: #6a4be0; --avg: #1b1830;
  --s0: #6a4be0; --s1: #1f9db0; --s2: #d9567f; --s3: #c98a12; --s4: #3f7fd9; --s5: #5aa350; --s6: #b455c8; --s7: #d0683a; --s8: #a8a5ba;
  --good: #2e9f7a; --redir: #8a88a8; --warn: #dda01e; --bad: #d4483f; --other: #b5b3c4; }
@media (prefers-color-scheme: dark) {
  :root { --bg: #100e1c; --card: #1a1730; --ink: #eeecf8; --muted: #a09dba; --line: #2a2646; --line-strong: #423d63;
    --grid: #262240; --axis: #423d63; --link: #b3a3ff; --accent: #9a84ff; --on-accent: #100e1c; --mark: #c3b5ff;
    --head-bg: #231d52; --head-ink: #f2f0fb;
    --gap-fill: #221e3a; --bar: #9a84ff; --avg: #eeecf8;
    --s0: #9a84ff; --s1: #4fc3d4; --s2: #ee7fa3; --s3: #e3ae45; --s4: #6fa5f0; --s5: #7fc474; --s6: #d17fe3; --s7: #e88d62; --s8: #6f6c86;
    --good: #3fb88f; --redir: #6f6c90; --warn: #e6b040; --bad: #ee6b62; --other: #4a4666; }
}
${COMMON}
h1 { font-size: 1.75rem; }
h2 { font-size: 1.3125rem; }
.brand { font-family: var(--head-font); font-size: 1.125rem; }
nav[aria-label="Range"] { gap: 0.5rem; }
nav[aria-label="Range"] a { background: var(--card); border-radius: 999px; }
nav[aria-label="Range"] a[aria-current] { background: var(--accent); color: var(--on-accent); }
button { background: var(--ink); color: var(--bg); border-color: var(--ink); }
input { border-radius: 10px; }
`;

export const LOOK_CSS: Readonly<Record<LookId, string>> = { a: HARBOUR, b: LOGBOOK, c: DUSK };
