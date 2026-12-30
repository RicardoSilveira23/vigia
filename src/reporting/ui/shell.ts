// The frame every screen sits in, and the pieces the screens are made of: the navigation, the panel
// with its heading, range and main figure, and the cards on the sheet under it. Complete in the HTML
// (R506); the script adds only the small top bar, the small form of the bar at the foot and the way
// back to the screen seen before.
//
// Under 1,000 px a screen is one column under a floating bar, from there on a side list beside the
// panel and a grid of cards. The server does not know the width: what only one of them shows is in
// the page for both, and app.css hides the other. A `data-part` names a piece that goes on from one
// screen to the next; it never holds a range or a visible text.
import type { Site } from "../../store";
import { maxBack, RANGE_LENGTHS, type Range, type RangeLength } from "../dates";
import type { Series } from "../queries";
import { ADD_HREF, MAX_BACK } from "../routes";
import { assetHref, BAR_COLOURS, FONT_PRELOAD } from "./assets";
import { rangeLabel } from "./chart";
import { comparedLine, dayButton, spanBefore } from "./components";
import { opener } from "./dialog";
import { formatNumber, headlineFigure, rowFigure } from "./format";
import { type Html, html } from "./html";
import { type IconName, icon, MARK } from "./icons";
import { siteColour, siteLetter } from "./site-mark";
import { changeOf, changeTone, type NewSite, newSitesWords, sitesChangeWords } from "./words";

export type Screen =
  | "home"
  | "site"
  | "sources"
  | "source"
  | "pages"
  | "page"
  | "settings"
  | "site-settings"
  | "sites"
  | "add"
  | "marks"
  | "remove"
  | "missing";

/** The four places of the navigation (R501). */
export type Place = "overview" | "sources" | "pages" | "settings";

const PLACES: readonly (readonly [Place, string, IconName])[] = [
  ["overview", "Overview", "dial"],
  ["sources", "Sources", "from"],
  ["pages", "Pages", "page"],
  ["settings", "Settings", "set"],
];

/** Another range of the same screen. */
export interface RangeLink {
  readonly length: RangeLength;
  readonly back: number;
}

/** The sites in the side list; null where a screen has none (see `screens.ts`). */
export interface SideSites {
  /** Where "All sites" leads; null with one site in all. */
  readonly all: string | null;
  readonly sites: readonly {
    readonly host: string;
    readonly href: string;
    /** It waits for its first visit. */
    readonly waiting: boolean;
  }[];
}

export interface Navigation {
  /** The place that is lit; null on an address that names nothing. */
  readonly place: Place | null;
  /** Where each place leads: the range and the site are kept (R503). */
  readonly links: Readonly<Record<Place, string>>;
  /** The site chosen; null over all sites. */
  readonly host: string | null;
  /** How many sites there are: the panel is as high as their list (V1). */
  readonly sites: number;
  readonly side: SideSites | null;
}

export interface Back {
  /** Where Back leads on a screen opened by its address (R505). */
  readonly href: string;
}

export interface Heading {
  /** What the screen is about: a site, "All sites", a page, "Settings". */
  readonly title: string;
  /** Said instead of the title under 1,000 px. */
  readonly narrow?: string;
  /** A second line: what the title belongs to. */
  readonly under?: string;
  /** Before the title: a site's letter, a country's flag. */
  readonly lead?: Html;
  /**
   * A screen over all sites or one of them. On a phone its name opens the list of sites; when wide
   * the side list does that, and Sources and Pages say which they are, with the scope beside it.
   */
  readonly scope?: { readonly view?: string };
  readonly back?: Back;
  /** Round buttons beside the title (`roundLink`). */
  readonly actions?: Html;
}

export interface RangeControl {
  /** The range drawn. */
  readonly range: Range;
  readonly today: string;
  /** The first day counted: no step leads before it (R482). */
  readonly since: string | null;
  readonly href: (link: RangeLink) => string;
}

export interface Hero {
  /** What the figure counts. */
  readonly label: string;
  /** Said beside the label. */
  readonly note?: string;
  /** The headline figure, also in the small top bar (R551); null when no day was counted. */
  readonly visits: number | null;
  /** What changed (`heroWords`), or another line of the class `say`. */
  readonly words: Html;
}

/** The sites of Overview and the graph of all of them, in place of a main figure and its graph. */
export interface Overview {
  /** All visits, for the small top bar (R551); null when no day was counted. */
  readonly visits: number | null;
  readonly body: Html;
}

/** The dark panel: heading and range, then the main figure beside its graph or words of its own. */
export interface Panel {
  readonly heading: Heading;
  readonly range?: RangeControl;
  readonly overview?: Overview;
  readonly hero?: Hero;
  /** The days of the figure (`graph`). */
  readonly graph?: Html;
  /** In place of a figure and a graph (`notice`). */
  readonly notice?: Html;
}

/**
 * How the cards stand when wide: "one" is three equal columns, "half" two, "set" three that end where
 * they end. From 1,000 to 1,299 px all have two. "pair" is two as wide as the list of sites and the
 * graph of Overview, which stand over them.
 */
export type SheetLayout = "one" | "half" | "set" | "pair";

/** What a screen gives; the rest of the page is the same for all. */
export interface ScreenParts {
  /** The document title, before ", Vigia". */
  readonly title: string;
  readonly panel: Panel;
  readonly layout?: SheetLayout;
  /** The cards (`section`); none leaves the sheet out. */
  readonly cards?: readonly Html[];
  /** The sheets that open over this screen (`dialog`). */
  readonly dialogs?: readonly Html[];
}

export interface ShellOptions extends ScreenParts {
  readonly screen: Screen;
  readonly nav: Navigation;
  /** The seeded preview: "Sample data" in the side list, and no worker (R476). */
  readonly preview: boolean;
  /** What it shows waits for its first visit: the script asks whether that came (R546). */
  readonly waits?: boolean;
}

/* ---------- pieces for the screens ---------- */

/** A site's letter on its colour (R519). */
export const letter = (site: Pick<Site, "id" | "host">): Html =>
  html`<span class="letter site-${siteColour(site.id) + 1}" aria-hidden="true">${siteLetter(site.host)}</span>`;

/** A round button of the heading that leads somewhere. */
export const roundLink = (name: IconName, label: string, href: string, className = ""): Html =>
  html`<a class="round${className === "" ? "" : ` ${className}`}" href="${href}" aria-label="${label}">${icon(name)}</a>`;

/**
 * The line under the main figure: the change in visits and what it is measured against (R510), or why
 * there is none (R512). With `before` its last words are the button that shows those days on the graph
 * (R526): for a graph drawn with `before`. Over several sites it says the visits of those without a
 * change apart (R513), and on a line of their own which sites they are: `fresh`.
 */
export function heroWords(
  series: Series,
  range: Range,
  today: string,
  before = false,
  fresh: readonly NewSite[] = [],
): Html {
  if (series.visits === null) return html`<p class="say">Nothing was counted in these days</p>`;
  const change = changeOf(series);
  if (change === null) return comparedLine(series, range, today);
  const { moved, added } = sitesChangeWords(change, series.newVisits);
  if (before) {
    const named = newSitesWords(series.newVisits, fresh, today);
    const last = named === null ? added : html`<span class="new-sites">${named}</span>`;
    return comparedLine(series, range, today, last);
  }
  const tone = changeTone(change);
  return html`<p class="say"><b${tone === null ? "" : html` class="${tone}"`}>${moved}</b> ${change.diff === 0 ? "as" : "than"} ${spanBefore(range.length)}${added === null ? "" : ` ${added}`}</p>`;
}

export interface Notice {
  readonly label?: string;
  /** Large, in place of the figure. */
  readonly words: string;
  readonly say?: string;
  /** What can be done about it (`mainLink`). */
  readonly action?: Html;
}

/** Words in the panel in place of a figure and a graph. */
export function notice({ label, words, say, action }: Notice): Html {
  const line = (cls: string, text?: string) =>
    text === undefined ? "" : html`<p class="${cls}">${text}</p>`;
  return html`<div class="notice">${line("label", label)}${line("notice-words", words)}${line("say", say)}${action ?? ""}</div>`;
}

/** The one main button of a panel or a page. */
export const mainLink = (text: string, href: string, name?: IconName): Html =>
  html`<a class="main-btn" href="${href}">${name === undefined ? "" : icon(name)}${text}</a>`;

export interface SectionHead {
  readonly title: string;
  /** "All" at the end of the line: the whole list on its own screen. */
  readonly all?: { readonly href: string; readonly label: string };
  /** A button or a word at the end of the line, in place of "All". */
  readonly side?: Html;
  /** What is under it shows a day that is read, which then stands at the end of the line (R531). */
  readonly daily?: boolean;
}

export function sectionHead(id: string, { title, all, side, daily }: SectionHead): Html {
  const end =
    all === undefined
      ? (side ?? "")
      : html`<a class="all" data-root href="${all.href}" aria-label="${all.label}">All${icon("right")}</a>`;
  return html`<div class="sec-head"><h2 id="${id}">${title}</h2>${end}${daily === true ? dayButton() : ""}</div>`;
}

export interface Section {
  /** Its stable name, also in the ids of its heading. */
  readonly part: string;
  /** How much of the grid it takes when wide: one column unless said. */
  readonly width?: "two" | "full";
  readonly head: SectionHead;
  readonly body: Html;
  /** It is of use only with the script, and does not show without it (R506). */
  readonly scripted?: boolean;
}

/** A section of the phone's sheet, a card when wide. */
export function section({ part, width, head, body, scripted }: Section): Html {
  const id = `sec-${part}`;
  const cls = width === undefined ? "sec" : `sec ${width}`;
  return html`<section class="${cls}" data-part="${part}"${scripted === true ? html` data-scripted` : ""} aria-labelledby="${id}">${sectionHead(id, head)}${body}</section>`;
}

/** A section of a few words, without a heading. */
export const plainSection = (part: string, body: Html, width: "two" | "full" = "full"): Html =>
  html`<section class="sec ${width}" data-part="${part}">${body}</section>`;

/** What stands in place of the lists of a range without a visit (R541d). */
export const noVisits = ({ visits }: Pick<Series, "visits">): Html =>
  plainSection(
    "none",
    html`<p class="empty-list">${visits === null ? "Nothing was counted in these days" : "No visits in these days"}</p>`,
  );

/* ---------- the panel ---------- */

const LENGTH_NAMES: Readonly<Record<RangeLength, string>> = {
  "7d": "7 days",
  "30d": "30 days",
  "12m": "12 months",
};

function step(direction: "left" | "right", back: number | null, control: RangeControl): Html {
  const { length } = control.range;
  const label = `${direction === "left" ? "Earlier" : "Later"} ${LENGTH_NAMES[length]}`;
  if (back === null)
    return html`<button type="button" class="step" disabled aria-label="${label}">${icon(direction)}</button>`;
  return html`<a class="step" href="${control.href({ length, back })}" aria-label="${label}">${icon(direction)}</a>`;
}

/** The days shown between the steps, and how far they reach (R40, R482). */
function rangeControl(control: RangeControl): Html {
  const { range, today, since, href } = control;
  // The next step would start before 1970, or past the furthest any address may go (R40), or no
  // day before the range drawn was counted (R482).
  const furthest = Math.min(MAX_BACK, maxBack(range.length, today));
  const counted = since !== null && since < range.from;
  const earlier = range.back >= furthest || !counted ? null : range.back + 1;
  const later = range.endsToday ? null : range.back - 1;
  const lengths = RANGE_LENGTHS.map(
    (length) =>
      html`<a href="${href({ length, back: 0 })}" aria-label="${LENGTH_NAMES[length]}"${length === range.length ? html` aria-current="true"` : ""}><span class="short">${length}</span><span class="long">${LENGTH_NAMES[length]}</span></a>`,
  );
  return html`<div class="range" data-part="range"><div class="days">${step("left", earlier, control)}<b>${rangeLabel(range, today)}</b>${step("right", later, control)}</div><nav class="lengths" aria-label="How far back">${lengths}</nav></div>`;
}

const backLink = ({ href }: Back): Html =>
  html`<a class="round" data-back href="${href}" aria-label="Back">${icon("left")}</a>`;

function title({ title: name, narrow, under, scope, lead }: Heading): Html {
  if (narrow !== undefined)
    return html`<h1 class="title"><span class="tt narrow">${narrow}</span><span class="whole"><span class="tt">${name}</span></span></h1>`;
  if (scope === undefined)
    return html`${lead ?? ""}<h1 class="title"><span class="tt">${name}</span>${under === undefined ? "" : html`<span class="under">${under}</span>`}</h1>`;
  const wide =
    scope.view === undefined
      ? html`<span class="tt" title="${name}">${name}</span>`
      : html`${scope.view}<span class="under">${name}</span>`;
  return html`<h1 class="title">${opener("sites", `${name}, choose a site`, "choose", html`${lead ?? MARK}<span class="tt">${name}</span>${icon("down")}`)}<span class="whole">${wide}</span></h1>`;
}

function panel(
  { heading, range, overview, hero, graph, notice: words }: Panel,
  sites: number,
): Html {
  const { back, actions, scope, lead } = heading;
  // The mark stands on a phone where there is nothing else to stand there.
  const mark = scope === undefined && back === undefined && lead === undefined ? MARK : "";
  const today =
    range === undefined || range.range.endsToday
      ? ""
      : html`<a class="today" href="${range.href({ length: range.range.length, back: 0 })}">Today${icon("right")}</a>`;
  const head = html`<header class="head" data-part="head">${back === undefined ? "" : backLink(back)}${mark}${title(heading)}${actions ?? ""}${today}${range === undefined ? "" : rangeControl(range)}</header>`;
  const main =
    hero === undefined
      ? (overview?.body ?? words ?? "")
      : html`<div class="stage"><div class="hero" data-part="hero"><p class="label">${hero.label}${hero.note === undefined ? "" : html` <span>${hero.note}</span>`}</p><p class="figure" data-part="figure"${hero.visits === null ? html` aria-label="Not counted"` : html` aria-label="${formatNumber(hero.visits)}"`}>${hero.visits === null ? "–" : headlineFigure(hero.visits)}</p>${hero.words}</div>${graph ?? ""}</div>`;
  const low = [hero, overview, words].every((part) => part === undefined) ? " low" : "";
  return html`<section class="panel${low}" data-part="panel" data-rows="${Math.max(1, Math.min(8, sites))}">${head}${main}</section>`;
}

/** The small bar at the top of a phone once the heading has gone (R551): the script shows it. */
function topBar({ heading, range, overview, hero }: Panel): Html {
  const days =
    range === undefined
      ? ""
      : html`<span class="when">${rangeLabel(range.range, range.today)}</span>`;
  const main = overview ?? hero;
  const figure =
    main === undefined
      ? ""
      : html`<b data-part="top-figure">${main.visits === null ? "–" : rowFigure(main.visits)}</b>`;
  return html`<div class="top-bar">${heading.back === undefined ? "" : backLink(heading.back)}<p aria-hidden="true"><span class="tt">${heading.narrow ?? heading.title}</span>${days}${figure}</p></div>`;
}

/* ---------- the navigation ---------- */

function placeLink([place, name, picture]: (typeof PLACES)[number], nav: Navigation): Html {
  const on = place === nav.place ? html` aria-current="page"` : "";
  // Its own name: in the small bar the words are not shown (R550).
  return html`<a data-root href="${nav.links[place]}"${on} aria-label="${name}">${icon(picture)}<span>${name}</span></a>`;
}

function sideSites({ side, host, place }: Navigation): Html {
  if (side === null) return html``;
  const current = html` aria-current="true"`;
  const all =
    side.all === null
      ? ""
      : html`<a data-root href="${side.all}"${host === null && place !== "settings" && place !== null ? current : ""}><span class="tt">All sites</span></a>`;
  const rows = side.sites.map(
    (site) =>
      html`<a data-root href="${site.href}" title="${site.host}"${site.host === host ? current : ""}><span class="tt">${site.host}</span>${site.waiting ? html`<em>new</em>` : ""}</a>`,
  );
  return html`<div class="side-head"><p id="side-sites">Sites</p><a href="${ADD_HREF}" aria-label="Add a site">${icon("plus")}</a></div><div class="side-sites" role="group" aria-labelledby="side-sites" data-part="side-sites">${all}${rows}</div>`;
}

function sideList(nav: Navigation, preview: boolean): Html {
  const [overview, sources, pages, settings] = PLACES.map((place) => placeLink(place, nav));
  return html`<nav class="side" aria-label="Main"><p class="brand">${MARK}Vigia</p>${overview}${sources}${pages}${sideSites(nav)}<div class="side-foot">${preview ? html`<p class="sample">Sample data</p>` : ""}</div>${settings}</nav>`;
}

/* ---------- the page ---------- */

/** The colour of the browser's and the installed app's bars: that of the screen's top (R552). */
const barColours = () =>
  BAR_COLOURS.map(
    ({ media, content }) => html`<meta name="theme-color" media="${media}" content="${content}">\n`,
  );

/** A whole page: the document, the side list, the panel, the sheet, the floating bar and what opens over them. */
export function renderShell(options: ShellOptions): string {
  const { nav, cards = [], dialogs = [] } = options;
  const sheet =
    cards.length === 0 ? "" : html`<div class="sheet ${options.layout ?? "one"}">${cards}</div>`;
  return html`<!DOCTYPE html>
<html lang="en"${options.preview ? html` data-sample` : ""}>
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="color-scheme" content="light dark">
${barColours()}<meta name="apple-mobile-web-app-status-bar-style" content="black-translucent">
<title>${options.title}, Vigia</title>
<link rel="icon" href="/favicon.svg" type="image/svg+xml">
<link rel="apple-touch-icon" href="/apple-touch-icon.png">
<link rel="manifest" href="/manifest.webmanifest">
<link rel="preload" href="${assetHref(FONT_PRELOAD)}" as="font" type="font/woff2" crossorigin>
<link rel="stylesheet" href="${assetHref("/assets/app.css")}">
<script src="${assetHref("/assets/app.js")}"></script>
</head>
<body data-screen="${options.screen}">
${sideList(nav, options.preview)}
<div class="top-edge" aria-hidden="true"></div>
${topBar(options.panel)}
<main id="main" tabindex="-1"${options.waits === true ? html` data-waits=""` : ""}>${panel(options.panel, nav.sites)}${sheet}</main>
<nav class="tabs" aria-label="Main">${PLACES.map((place) => placeLink(place, nav))}</nav>
${dialogs}
</body>
</html>
`.text;
}
