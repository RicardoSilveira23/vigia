// The chrome of every page: the header, the tabs, the range with its steps, the share menu, the
// theme button and the bottom bar (the look doc, Layout: Header and Moving around; R361, R363,
// R365, R366). One function draws them for every page. Each control is in the page once at each
// width: a copy that is not in use at a width is `display: none` there, so assistive technology
// does not find it either. Every control is a link or a form, so each works without script.

import { MARK_LINE, MARK_RING } from "./assets";
import { STATE_WORD } from "./checks";
import { html, type SafeHtml } from "./escape";
import { rangeParams, rangeQuery, sitePath, tabHref } from "./links";
import { type RangeTarget, stepRange } from "./range";
import {
  DEFAULT_GRAIN,
  DEFAULT_MEASURE,
  DEFAULT_TAB,
  type Query,
  TABS,
  type TabName,
} from "./rules";
import { renderStateShape, type State } from "./state-mark";
import { plain } from "./terms";
import { safeBack } from "./theme";

type OkQuery = Extract<Query, { ok: true }>;

/** The theme a reader picked; with no pick the page follows the system (R177). */
export type Theme = "light" | "dark";

/** R363: the sites the bottom bar leads to from Sites and Collection status. */
export interface Leads {
  /** The site with the most visits in the range, or null with no site. */
  readonly busiest: string | null;
  /** The site with the worst check, or null when every check is Good. */
  readonly worst: string | null;
}

/** What the range control needs: the page it moves, its tab, the clock and the oldest stored data. */
export interface RangeSpec {
  readonly path: string;
  readonly tab: TabName;
  readonly now: Date;
  readonly earliest: Date | null;
}

/** Where a page is: it decides the title, the tools, the tabs and the current place in the bottom bar. */
export type Where =
  | { readonly kind: "plain" }
  | {
      readonly kind: "status";
      readonly query: OkQuery;
      readonly leads: Leads;
      /** The page the status page was opened from, as its footer link says; only a path of this origin is used. */
      readonly from?: string | null;
    }
  | {
      readonly kind: "sites";
      readonly query: OkQuery;
      readonly range: RangeSpec;
      readonly leads: Leads;
    }
  | {
      readonly kind: "site";
      readonly site: string;
      readonly sites: readonly string[];
      readonly query: OkQuery;
      readonly range: RangeSpec;
      /** The worst state of the site's checks when one is not Good; null when all is well. */
      readonly state: State | null;
    };

export interface Chrome {
  readonly header: SafeHtml;
  /** The rows of the header alone, for a page that adds to the band under them (`bandHeader`). */
  readonly top: SafeHtml;
  /** The address of the page, for the footer's link to Collection status to carry. */
  readonly self: string;
  /** The range under the band, below 1024 px; none on a page without figures. */
  readonly range: SafeHtml | null;
  /** The bar at the bottom, below 700 px; none on a page that is not about the sites. */
  readonly bar: SafeHtml | null;
}

const svg = (cls: string, size: number, body: SafeHtml) =>
  html`<svg class="${cls}" width="${String(size)}" height="${String(size)}" viewBox="0 0 24 24" aria-hidden="true" focusable="false">${body}</svg>`;
const stroke = (d: string) =>
  html`<path d="${d}" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>`;

const SHARE_ICON = svg("ic", 20, stroke("M12 15V3.5M7.5 7.5 12 3l4.5 4.5M6 11.5H5V21h14v-9.5h-1"));
const LINK_ICON = svg(
  "ic",
  20,
  stroke(
    "M10 14a4 4 0 0 0 5.7 0l3-3A4 4 0 0 0 13 5.3l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3A4 4 0 0 0 11 18.7l1-1",
  ),
);
const DOWNLOAD_ICON = svg("ic", 20, stroke("M12 3.5V15M7.5 11l4.5 4.5 4.5-4.5M5 20.5h14"));
/** The theme button's icon: a disc half filled, the same for both themes. */
const THEME_ICON = svg(
  "ic",
  20,
  html`<path d="M12 3a9 9 0 0 0 0 18z" fill="currentColor"/><circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" stroke-width="2"/>`,
);
const chevron = (d: string, cls: string | null) =>
  html`<svg${cls === null ? null : html` class="${cls}"`} width="9" height="15" viewBox="0 0 8 13" aria-hidden="true" focusable="false"><path d="${d}" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
const CARET = html`<svg class="caret" viewBox="0 0 12 12" width="12" height="12" aria-hidden="true" focusable="false"><path d="M2.5 4.5l3.5 3.5 3.5-3.5"/></svg>`;
const BACK_ICON = chevron("M6.5 1.5l-5 5 5 5", "chev");

/** The bottom bar's icons, filled. */
const PLACE_ICONS = {
  sites:
    "M4 3h5a1 1 0 0 1 1 1v5a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1zm11 0h5a1 1 0 0 1 1 1v5a1 1 0 0 1-1 1h-5a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1zM4 14h5a1 1 0 0 1 1 1v5a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1v-5a1 1 0 0 1 1-1zm11 0h5a1 1 0 0 1 1 1v5a1 1 0 0 1-1 1h-5a1 1 0 0 1-1-1v-5a1 1 0 0 1 1-1z",
  traffic:
    "M4 12h3a1 1 0 0 1 1 1v8H3v-8a1 1 0 0 1 1-1zm6.5-9h3a1 1 0 0 1 1 1v17h-5V4a1 1 0 0 1 1-1zM17 8h3a1 1 0 0 1 1 1v12h-5V9a1 1 0 0 1 1-1z",
  pages:
    "M6 2h7v6a1 1 0 0 0 1 1h6v12a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V3a1 1 0 0 1 1-1zm9 .5L19.5 7H15z",
  health: "M12 21S3.5 15.5 3.5 9.3A4.8 4.8 0 0 1 12 6.3a4.8 4.8 0 0 1 8.5 3C20.5 15.5 12 21 12 21z",
} as const;

type Place = keyof typeof PLACE_ICONS;

/** The mark and the name as one link to Sites (`href` keeps the range). `title` makes it the phone's title. */
export function brand(href = "/", title = false): SafeHtml {
  return html`<a class="brand${title ? null : html` wide`}" href="${href}"><svg class="mark" viewBox="0 0 24 24" width="24" height="24" aria-hidden="true" focusable="false"><path fill="currentColor" fill-rule="evenodd" d="${MARK_RING}"/><path class="mark-line" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" d="${MARK_LINE}"/></svg><span class="brand-name">Vigia</span></a>`;
}

/**
 * R178, R180: the theme button, a link to `/theme` that sets the cookie and returns to `back`. The
 * page holds both links (to dark and to light) and the style sheet shows the one that switches away
 * from the page's theme: by the class the server wrote on the root, or with none by the system's
 * scheme, so the name is right in the first paint with or without script.
 */
export function themeButton(back: string): SafeHtml {
  const href = (to: Theme) => `/theme?to=${to}&back=${encodeURIComponent(back)}`;
  return html`<a class="ib theme to-dark" href="${href("dark")}" rel="nofollow" aria-label="Switch to dark">${THEME_ICON}</a>
<a class="ib theme to-light" href="${href("light")}" rel="nofollow" aria-label="Switch to light">${THEME_ICON}</a>
`;
}

/**
 * R366, the look doc, Header: the share menu, a disclosure that opens without script. "Copy link" is
 * a link to the page itself, which the script copies instead; "Download CSV" is the same address with
 * `format=csv` (R172). It is on a site's pages only.
 */
function shareMenu(self: string): SafeHtml {
  const csv = `${self}${self.includes("?") ? "&" : "?"}format=csv`;
  return html`<details class="menu share-menu">
<summary class="ib" aria-label="Share or download">${SHARE_ICON}</summary>
<div class="mn">
<a class="copy" href="${self}">${LINK_ICON}Copy link</a>
<a class="csv" href="${csv}" download>${DOWNLOAD_ICON}Download CSV</a>
</div>
</details>
`;
}

/** The named ranges: the short name the control shows, and the long one its link is named by. */
const RANGES = [
  { range: "24h", short: "24h", label: "24 hours" },
  { range: "7d", short: "7d", label: "7 days" },
  { range: "30d", short: "30d", label: "30 days" },
  { range: "90d", short: "90d", label: "90 days" },
  { range: "12m", short: "12m", label: "12 months" },
  { range: "all", short: "All", label: "All" },
] as const;

function presetTarget(range: (typeof RANGES)[number]["range"]): RangeTarget {
  return { range, from: undefined, to: undefined, end: undefined };
}

/** R70, R71: a link to the earlier or later period, or the same element without an address, faded. */
function step(direction: "earlier" | "later", query: OkQuery, spec: RangeSpec): SafeHtml {
  const label = direction === "earlier" ? "Earlier period" : "Later period";
  const icon = chevron(direction === "earlier" ? "M6.5 1.5l-5 5 5 5" : "M1.5 1.5l5 5-5 5", null);
  const inner = html`${icon}<span class="visually-hidden">${label}</span>`;
  const target = stepRange(query, spec.now, direction, spec.earliest);
  return target === null
    ? html`<a class="step ${direction} ib" aria-disabled="true">${inner}</a>`
    : html`<a class="step ${direction} ib" href="${tabHref(spec.path, query, spec.tab, query.measure, target)}">${inner}</a>`;
}

/**
 * R31, R70, R72, R76, R365: the six named ranges between a step to the earlier period and one to the
 * later. Picking a range returns to the latest period; the steps keep the tab and the measure.
 * `where` is the copy's place: in the header from 1024 px, in a row under the band below it.
 */
function rangeControl(query: OkQuery, spec: RangeSpec, where: "head" | "row"): SafeHtml {
  const link = (r: (typeof RANGES)[number]) =>
    html`<a href="${tabHref(spec.path, query, spec.tab, query.measure, presetTarget(r.range))}"${r.short === r.label ? null : html` aria-label="${r.short}, ${r.label}"`}${query.range === r.range ? html` aria-current="true"` : null}>${r.short}</a>`;
  return html`<nav class="range ${where === "head" ? "in-head" : "in-row"}" aria-label="Range">
${step("earlier", query, spec)}<div class="presets" role="group" aria-label="Presets">${RANGES.map(link)}</div>${step("later", query, spec)}
</nav>`;
}

/**
 * R152: the site switcher, a form that goes to the chosen site with the range and the tab kept. It
 * is a select with no box of its own; the button is for pages without script, and with script a
 * change submits the form. On a phone it is the page's title.
 */
function siteSwitcher(site: string, sites: readonly string[], query: OkQuery, cls: string) {
  const tab = query.tab;
  const kept = [
    ...rangeParams(query),
    ...(tab === DEFAULT_TAB ? [] : [`tab=${tab}`]),
    ...(query.measure === DEFAULT_MEASURE ? [] : [`measure=${query.measure}`]),
    ...(query.grain === DEFAULT_GRAIN ? [] : [`grain=${query.grain}`]),
    // R165: the order of the Pages list survives a change of site.
    ...(tab === "pages" && query.page === undefined && query.order === "changed"
      ? ["order=changed"]
      : []),
  ];
  return html`<form class="switcher${cls}" method="get" action="${sitePath(site)}">
${kept.map((param) => {
  const [name = "", value = ""] = param.split("=");
  return html`<input type="hidden" name="${name}" value="${value}">
`;
})}<span class="pick"><select name="site" aria-label="Site">
${sites.map(
  (s) => html`<option value="${s}"${s === site ? html` selected` : null}>${s}</option>
`,
)}</select>${CARET}</span>
<button type="submit">Show</button>
</form>`;
}

const TAB_LABELS: Readonly<Record<TabName, string>> = {
  traffic: plain("traffic"),
  pages: plain("pages"),
  health: plain("health"),
};

/** R64, R151: three links under the header from 700 px; Health carries the state's shape when not Good. */
function tabBar(where: Extract<Where, { kind: "site" }>, current: TabName): SafeHtml {
  const { site, query, state } = where;
  return html`<nav aria-label="Tabs">
${TABS.map((tab) => html`<a href="${tabHref(sitePath(site), { ...query, page: undefined }, tab)}"${tab === current ? html` aria-current="page"` : null}>${TAB_LABELS[tab]}${tab === "health" && state !== null ? renderStateShape(state, STATE_WORD[state]) : null}</a>\n`)}</nav>`;
}

/**
 * The look doc, Moving around; R363: below 700 px a bar at the bottom holds Sites, Traffic, Pages and
 * Health. On a site's pages they lead to that site's tabs with the range kept; from Sites and from
 * Collection status Traffic and Pages lead to the site with the most visits, Health to the one with
 * the worst check, or to the first when every check is Good.
 */
function bottomBar(where: Exclude<Where, { kind: "plain" }>): SafeHtml {
  // Collection status has no range of its own; its query is the default one and adds nothing.
  const query = where.query;
  const tabOf = (site: string | null, tab: TabName) =>
    site === null ? "/" : tabHref(sitePath(site), { ...query, page: undefined }, tab);
  const busiest = where.kind === "site" ? where.site : where.leads.busiest;
  const worst = where.kind === "site" ? where.site : (where.leads.worst ?? where.leads.busiest);
  const current: Place | null =
    where.kind === "sites"
      ? "sites"
      : where.kind === "site"
        ? where.query.page === undefined
          ? where.query.tab
          : "pages"
        : null;
  const state = where.kind === "site" ? where.state : null;
  const items: readonly (readonly [Place, string, string])[] = [
    ["sites", plain("sites"), `/${rangeQuery(query)}`],
    ["traffic", TAB_LABELS.traffic, tabOf(busiest, "traffic")],
    ["pages", TAB_LABELS.pages, tabOf(busiest, "pages")],
    ["health", TAB_LABELS.health, tabOf(worst, "health")],
  ];
  return html`<nav class="tabbar narrow" aria-label="Sections">
${items.map(
  ([place, label, href]) =>
    html`<a href="${href}"${place === current ? html` aria-current="page"` : null}><span class="tb-icon">${svg("ic", 24, html`<path d="${PLACE_ICONS[place]}" fill="currentColor"/>`)}${place === "health" && state !== null ? renderStateShape(state, STATE_WORD[state]) : null}</span>${label}</a>\n`,
)}</nav>
`;
}

/**
 * Where the status page's back link returns: the page it was opened from when that is a path of
 * this origin (`safeBack`: one leading slash, no scheme, no host, no control character, bounded),
 * else Sites. It never leads off this origin.
 */
export function statusBack(from: string | null | undefined): string {
  return safeBack(from ?? null);
}

/** The back link's words: the name of the page it returns to, as the frame writes it. */
export function backName(href: string): string {
  const url = new URL(href, "http://origin.invalid");
  if (url.pathname === "/") return plain("sites");
  if (!url.pathname.startsWith("/site/")) return "Back";
  if (url.searchParams.has("page")) return TAB_LABELS.pages;
  const tab = url.searchParams.get("tab");
  return tab === "pages" || tab === "health" ? TAB_LABELS[tab] : TAB_LABELS.traffic;
}

/** The address this page is at, for the theme button to return to and for Copy link. */
function selfOf(where: Where): string {
  switch (where.kind) {
    case "plain":
      return "/";
    case "status": {
      const from = statusBack(where.from);
      return from === "/" ? "/status" : `/status?from=${encodeURIComponent(from)}`;
    }
    case "sites":
      return tabHref("/", where.query, DEFAULT_TAB);
    case "site":
      return tabHref(sitePath(where.site), where.query, where.query.tab);
  }
}

/** The top of the band: the header's rows, then what a page adds under them (R368's notice, the state of Collection status). */
export function bandHeader(top: SafeHtml, under: SafeHtml | null): SafeHtml {
  return html`<header class="band top">
${top}${under}</header>`;
}

/** One function for the header, the tabs, the range and the bottom bar of every page. */
export function renderChrome(where: Where): Chrome {
  const self = selfOf(where);
  const tools = html`<span class="tools">
${where.kind === "site" ? shareMenu(self) : null}${themeButton(self)}</span>`;
  const home =
    where.kind === "sites" || where.kind === "site" ? `/${rangeQuery(where.query)}` : "/";
  const title = (() => {
    switch (where.kind) {
      case "plain":
      case "sites":
        return brand(home, true);
      case "status": {
        // The status page opens from the foot of each page; its back link returns there, by address.
        const back = statusBack(where.from);
        return html`${brand(home)}
<span class="slash wide" aria-hidden="true">/</span>
<span class="where wide">Collection status</span>
<a class="back title narrow" href="${back}">${BACK_ICON}${backName(back)}</a>`;
      }
      case "site": {
        const pathView = where.query.page !== undefined;
        const pages = tabHref(sitePath(where.site), where.query, "pages");
        return html`${brand(home)}
<span class="slash wide" aria-hidden="true">/</span>
${siteSwitcher(where.site, where.sites, where.query, pathView ? " wide" : "")}${
  pathView
    ? html`
<a class="back title narrow" href="${pages}">${BACK_ICON}${where.site}</a>`
    : null
}`;
      }
    }
  })();
  const figures = where.kind === "sites" || where.kind === "site";
  const top = html`<div class="bar">
${title}
<span class="sp"></span>
${figures ? rangeControl(where.query, where.range, "head") : null}
${tools}
</div>
${where.kind === "site" ? tabBar(where, where.query.page === undefined ? where.query.tab : "pages") : null}`;
  return {
    header: bandHeader(top, null),
    top,
    self,
    range: figures ? rangeControl(where.query, where.range, "row") : null,
    bar: where.kind === "plain" ? null : bottomBar(where),
  };
}
