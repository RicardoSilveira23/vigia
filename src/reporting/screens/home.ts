// Overview over all sites: a row for each beside the graph of all visits, which a phone keeps under one
// line at its foot (R520 to R523). Before the first visit of any site it says what to do (R524). Reads
// only.

import type { Range } from "../dates";
import type { Usual } from "../queries";
import {
  addUp,
  barVisits,
  type HomeView,
  homeView,
  packBars,
  type QueryContext,
  type RangeChoice,
  type SiteSummary,
} from "../queries";
import type { Series } from "../queries/series";
import { ADD_HREF, homeHref, type Order, pagesHref, siteHref } from "../routes";
import { graph, scaleLines, weekdayName } from "../ui/chart";
import { dayButton, snippetLine, spanBefore } from "../ui/components";
import { choices, dialog, opener } from "../ui/dialog";
import { barPieces, counted } from "../ui/figures";
import { formatNumber, rowFigure } from "../ui/format";
import { type Html, html } from "../ui/html";
import { icon } from "../ui/icons";
import { topPageRows } from "../ui/page-list";
import {
  letter,
  mainLink,
  notice,
  noVisits,
  type Overview,
  roundLink,
  type ScreenParts,
  section,
} from "../ui/shell";
import { siteColour } from "../ui/site-mark";
import { firstSourcesCard } from "../ui/source-lists";
import { changeOf, changeTone, changeWords, rowChangeWords, sitesChangeWords } from "../ui/words";

export interface HomeContext extends QueryContext {
  readonly range: Required<RangeChoice>;
  readonly order: Order;
  /** Origin the snippet loads count.js from (VIGIA_INGEST_ORIGIN). */
  readonly ingestOrigin: string;
}

/* ---------- before the first visit (R524) ---------- */

/** The place that is asked for: Overview, or Sources or Pages over all sites. */
export type Before = "Overview" | "Sources" | "Pages";

const STEPS = [
  ["plus", "Add the address of your site"],
  ["copy", "Paste one piece of code into its pages"],
  ["dial", "Visits show here from the first one"],
] as const;

/** No sites yet: what Vigia is, the way to add one, and how it works. */
function firstRun(view: Before): ScreenParts {
  const steps = STEPS.map(
    ([picture, words]) => html`<li><span class="tile">${icon(picture)}</span>${words}</li>`,
  );
  return {
    title: view,
    panel: {
      heading: { title: view, ...(view === "Overview" ? { narrow: "Vigia" } : {}) },
      notice: notice({
        words: "No sites yet",
        say: "Vigia counts the visits to your own sites. It takes one piece of code in each page.",
        action: mainLink("Add a site", ADD_HREF, "plus"),
      }),
    },
    layout: "pair",
    cards: [
      section({
        part: "how",
        head: { title: "How it works" },
        body: html`<ol class="how">${steps}</ol>`,
      }),
    ],
  };
}

/**
 * The code with one main button that copies it: the script finds both by what stands around them. A
 * narrow screen breaks the line before the file's name.
 */
function codeToPaste(ingestOrigin: string): Html {
  const line = snippetLine(ingestOrigin);
  const file = line.lastIndexOf("count.js");
  return html`<section class="sec two" data-part="code" aria-label="The code to paste"><p class="step-left"><b>One step left.</b> Paste this code into every page, before <code>&lt;/head&gt;</code>. The first visit shows here at once.</p><div class="to-paste"><pre><code>${line.slice(0, file)}<wbr>${line.slice(file)}</code></pre><button type="button" class="main-btn" data-copy data-scripted><span class="cp-idle">${icon("copy")}Copy the code</span><span class="cp-done">${icon("check")}Copied</span></button></div><p class="sr" role="status" data-copy-status></p></section>`;
}

/** Sites are there and none was visited yet: the step that is left, and the sites that wait. */
function waitingForFirst(
  view: Before,
  { store, range, ingestOrigin }: Pick<HomeContext, "store" | "range" | "ingestOrigin">,
): ScreenParts {
  const rows = store
    .sites()
    .map(
      (site) =>
        html`<a class="site-row" href="${siteHref(site.host, range)}">${letter(site)}<span class="nm"><strong>${site.host}</strong><small>${WAITS}</small></span>${icon("right")}</a>`,
    );
  return {
    title: view === "Overview" ? "All sites" : `${view}, All sites`,
    panel: {
      heading: {
        title: "All sites",
        scope: view === "Overview" ? {} : { view },
      },
      notice: notice({ label: "Added, not counted yet", words: "Waiting for the first visit" }),
    },
    layout: "set",
    cards: [
      codeToPaste(ingestOrigin),
      section({
        part: "waiting",
        head: {
          title: "Sites",
          side: html`<a class="quiet-btn" href="${ADD_HREF}">${icon("plus")}Add</a>`,
        },
        body: html`${rows}`,
      }),
    ],
  };
}

/**
 * What Overview, Sources and Pages over all sites show until a site has been visited (R524); null
 * from then on.
 */
export function beforeFirstVisit(
  view: Before,
  context: Pick<HomeContext, "store" | "range" | "ingestOrigin">,
): ScreenParts | null {
  const sites = context.store.sites();
  if (sites.length === 0) return firstRun(view);
  return sites.some((site) => site.lastHitAt !== null) ? null : waitingForFirst(view, context);
}

/* ---------- the sites ---------- */

const WAITS = "Waiting for its first visit";

/** Rows the list shows before its button (R520). */
export const SHOWN_SITES = 8;

/** The sites in the order asked for (R521), those that wait for a first visit last. */
function ordered(sites: readonly SiteSummary[], order: Order): SiteSummary[] {
  const size = ({ series }: SiteSummary) => Math.abs(changeOf(series)?.diff ?? -1);
  const has = ({ series }: SiteSummary) => (changeOf(series) === null ? 0 : 1);
  const by: Readonly<Record<Order, (a: SiteSummary, b: SiteSummary) => number>> = {
    most: () => 0,
    change: (a, b) => has(b) - has(a) || size(b) - size(a),
    name: (a, b) => a.site.host.localeCompare(b.site.host),
  };
  const waits = ({ site }: SiteSummary) => (site.lastHitAt === null ? 1 : 0);
  return [...sites].sort((a, b) => waits(a) - waits(b) || by[order](a, b));
}

const ORDERS: Readonly<Record<Order, string>> = {
  most: "Most visits",
  change: "Biggest change",
  name: "Name",
};

const orderButton = (order: Order): Html =>
  opener("order", `Order: ${ORDERS[order]}`, "round", icon("sort"));

/** The orders to choose from, each the same screen in that order (R521). */
const orderDialog = (order: Order, range: Required<RangeChoice>): Html =>
  dialog({
    name: "order",
    title: "Order of the sites",
    body: choices(
      (Object.keys(ORDERS) as Order[]).map((one) => ({
        href: homeHref(range, one),
        name: ORDERS[one],
        chosen: one === order,
        ...(one === order ? { end: icon("check") } : {}),
      })),
    ),
  });

/**
 * The bar of a site, its pieces as wide as their attributes say (R514, R573). Without a change nothing is
 * marked in it.
 */
function siteBar(series: Series, most: number): Html {
  const pieces = barPieces(series.visits ?? 0, changeOf(series)?.before ?? null, most);
  return html`<span class="bar" aria-hidden="true">${pieces.map(([name, width]) => html`<svg class="${name}" width="${width}%"/>`)}</span>`;
}

/** The words of a change with its colour (R510, R511). */
function toned(words: string, series: Series): Html {
  const change = changeOf(series);
  const tone = change === null ? null : changeTone(change);
  return tone === null ? html`${words}` : html`<b class="${tone}">${words}</b>`;
}

/**
 * What is usual on each day, in whole visits as the graph says it, and the visits of the running day it
 * is compared with (R534): the script says from them what a day that is read changed.
 */
function usualOf({ bars, soFar }: Usual): Html {
  const whole = bars.map((usual) => (usual === null ? null : Math.round(usual)));
  const running = soFar === null || whole.at(-1) == null ? "" : html` data-so-far="${soFar}"`;
  return html` data-usual="${packBars(whole)}"${running}`;
}

/** The scale of a site's graph for the script: "50:73.3 100:46.5", visits and how far from the top. */
const packScale = (series: Series) =>
  scaleLines(Math.max(0, ...series.bars.map((bar) => bar.visits ?? 0)))
    .map(({ words, height }) => `${words}:${Math.round((100 - height) * 10) / 10}`)
    .join(" ");

/**
 * One site: letter, name, visits, bar and change, a link to its screen. It carries the days of its own
 * graph, which the script shows beside the list while the row is pointed at (R523).
 */
function siteRow(
  { site, series, usual }: SiteSummary,
  most: number,
  view: HomeView,
  link: string,
): Html {
  const visits = series.visits ?? 0;
  const change = changeOf(series);
  const words = rowChangeWords(series, view.range);
  const spoken = [
    site.host,
    counted(visits, "visit"),
    change === null
      ? words
      : `${changeWords(change.diff, formatNumber)} ${change.diff === 0 ? "as" : "than"} ${spanBefore(view.range.length)}`,
  ].filter((said) => said !== "");
  const days = packBars(barVisits(series));
  return html`<li id="site-of-${site.id}"><a class="site site-${siteColour(site.id) + 1}" href="${link}" aria-label="${spoken.join(", ")}" data-days="${days}"${usualOf(usual)} data-scale="${packScale(series)}">${letter(site)}<span class="line"><span class="nm">${site.host}</span><span class="v">${rowFigure(visits)}</span></span>${siteBar(series, most)}<span class="c${change === null ? " none" : ""}">${toned(words, series)}</span></a></li>`;
}

/** A site never visited: its name and that it waits, no bar and no figure. */
const waitingRow = ({ site }: SiteSummary, link: string): Html =>
  html`<li id="site-of-${site.id}"><a class="site waits site-${siteColour(site.id) + 1}" href="${link}">${letter(site)}<span class="line"><span class="nm">${site.host}</span></span><span class="wait">${WAITS}</span></a></li>`;

/** What the mark in the bars stands for on each day that is read. */
const usualNames = ({ length, buckets, endsToday }: Range) =>
  buckets.map(({ key }, i) => {
    if (endsToday && i === buckets.length - 1) return "usual by now";
    return `a usual ${length === "12m" ? "month" : weekdayName(key)}`;
  });

/** The list of sites under its legend: the mark in the bars is the span before. */
function siteList(
  rows: readonly SiteSummary[],
  view: HomeView,
  range: Required<RangeChoice>,
): Html {
  const compared = rows.some(({ series }) => changeOf(series) !== null);
  const most = Math.max(
    0,
    ...rows.flatMap(({ series }) => [series.visits ?? 0, changeOf(series)?.before ?? 0]),
  );
  const items = rows.map((row, i) => {
    const link = siteHref(row.site.host, range);
    // One button before the rest (R520): a `details`, so that it opens without the script.
    const rest =
      i === SHOWN_SITES
        ? html`<li class="more-sites" id="more-sites"><details><summary>Show all ${rows.length} sites${icon("down")}</summary></details></li>`
        : "";
    return html`${rest}${row.site.lastHitAt === null ? waitingRow(row, link) : siteRow(row, most, view, link)}`;
  });
  const legend = html`<p class="stands-for" data-usual="${usualNames(view.range).join("|")}"${compared ? "" : html` hidden`}><i></i><span>${spanBefore(view.range.length)}</span></p>`;
  const shown = Math.max(1, Math.min(SHOWN_SITES, rows.length));
  return html`<div class="sites" role="group" aria-labelledby="sec-sites" data-part="sites" data-rows="${shown}"><div class="caption"><h2 id="sec-sites">Visits</h2>${dayButton()}${legend}</div><ul>${items}</ul></div>`;
}

/* ---------- all of them together ---------- */

/** What changed over all sites, the visits of new ones said apart (R513), or that there are none. */
function totalWords({ total }: HomeView): Html {
  if (total.visits === null) return html`Nothing was counted in these days`;
  const change = changeOf(total);
  if (change === null) return html`${total.visits === 0 ? "No visits in these days" : ""}`;
  const { moved, added } = sitesChangeWords(change, total.newVisits);
  return html`${moved}${added === null ? "" : html` <span class="added">${added}</span>`}`;
}

/**
 * All visits: one line and its graph. When wide the line stands over the graph; on a phone it is the
 * button at the foot that opens it (R522). Few sites leave room for it, so it comes open.
 */
function totalPart(view: HomeView, few: boolean): Html {
  const { total, today, range, usual, sites } = view;
  const figure = html`<b${total.visits === null ? "" : html` aria-label="${formatNumber(total.visits)}"`}>${total.visits === null ? "–" : rowFigure(total.visits)}</b>`;
  const words = html`<span class="words">${totalWords(view)}</span>`;
  // Its usual is that of the sites that have one: what the others had on a day is said apart (R513).
  const has = (site: SiteSummary, bar: number) => (site.usual.bars[bar] ?? null) !== null;
  const fresh = addUp(
    sites.map((site) =>
      barVisits(site.series).map((visits, bar) => (has(site, bar) ? null : visits)),
    ),
  );
  const running = sites.filter((site) => has(site, total.bars.length - 1));
  const soFar = range.endsToday
    ? running.reduce((sum, site) => sum + (site.usual.soFar ?? 0), 0)
    : null;
  return html`<div class="total" data-part="total"${usualOf({ bars: usual.bars, soFar })} data-new="${packBars(fresh)}"><p class="total-line"><span class="name">All visits</span>${figure}${words}</p><details${few ? html` open` : ""}><summary><span class="name">All visits</span>${words}${figure}${icon("down")}</summary>${graph({ range, today, series: total, usual, parts: true, scale: true })}</details></div>`;
}

/** How many sites stand there, for the sizes of their rows. */
const crowd = (rows: number) => (rows < 4 ? " few" : rows < 7 ? " some" : " many");

function overview(
  view: HomeView,
  rows: readonly SiteSummary[],
  range: Required<RangeChoice>,
): Overview {
  return {
    visits: view.total.visits,
    body: html`<div class="stage beside${crowd(rows.length)}">${siteList(rows, view, range)}${totalPart(view, rows.length < 4)}</div>`,
  };
}

/** Under the list and the graph when wide: where visits come from, and the most visited pages. */
function below(view: HomeView, range: Required<RangeChoice>): Html[] {
  const { total, topSources, topPages, sites } = view;
  const { visits } = total;
  const days = barVisits(total);
  if (visits === null || visits === 0) return [noVisits(total)];
  const hosts = sites.map(({ site }) => site.host);
  return [
    // Every visit has one referrer or none: the whole list adds up to all visits.
    ...firstSourcesCard(
      "referrer",
      topSources,
      { host: null, hosts, visits, days, range },
      { visits, days },
    ),
    section({
      part: "pages",
      head: {
        title: "Most visited pages",
        all: { href: pagesHref(null, range), label: "All pages" },
        daily: true,
      },
      body: topPageRows(topPages, view.range),
    }),
  ];
}

/** Overview over all sites. */
export function homeScreen(context: HomeContext): ScreenParts {
  const { range, order } = context;
  const before = beforeFirstVisit("Overview", context);
  if (before !== null) return before;
  const view = homeView(context, range);
  const { total, today, sites } = view;
  // A range that ends before a site was added has no row of it (R520).
  const rows = ordered(
    sites.filter(({ site, series }) => site.lastHitAt === null || series.visits !== null),
    order,
  );
  const sorts = sites.length > 1;
  return {
    title: "All sites",
    ...(sorts ? { dialogs: [orderDialog(order, range)] } : {}),
    panel: {
      heading: {
        title: "All sites",
        scope: {},
        actions: html`${roundLink("plus", "Add a site", ADD_HREF, "wide-only")}${sorts ? orderButton(order) : ""}`,
      },
      range: {
        range: view.range,
        today,
        since: total.since,
        href: (link) => homeHref(link, order),
      },
      overview: overview(view, rows, range),
    },
    layout: "pair",
    cards: below(view, range),
  };
}
