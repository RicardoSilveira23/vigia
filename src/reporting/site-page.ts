// A site page: a header of two rows (mark, site switcher, range presets and steps; the three tabs and
// Share view), then the dates line and the one tab rendered per request (R64, R67, R72, R76, R151,
// R152). Only reads.

import { renderBanner } from "./banner";
import type { ChartType } from "./chart";
import { renderChartTypes } from "./chart-type";
import { readState } from "./check-figures";
import {
  type Check,
  otherChecks,
  type RangeFigures,
  STATE_WORD,
  siteStatus,
  worstCheck,
} from "./checks";
import { type CsvBlock, safeFileName } from "./csv";
import { timeDayShort } from "./dates";
import { html, type SafeHtml } from "./escape";
import { healthBlocks, renderHealthTab, shareWords } from "./health";
import { hoursNotCollected } from "./incomplete-hours";
import { brand, themeButton } from "./layout";
import { PAGES_FOOT, pagesBlocks, renderPagesTab } from "./pages-list";
import { pathBlocks, renderPathView } from "./path-view";
import { resolveRange, showsStateDays } from "./range";
import type { ReportingStore } from "./read-store";
import { DEFAULT_MEASURE, type PageOrder, type Query, TABS, type TabName } from "./rules";
import { renderStateShape } from "./state-mark";
import { plain } from "./terms";
import {
  earliestOf,
  estimateNote,
  incompleteNote,
  missedHoursNote,
  rangeDates,
  rangeQuery,
  renderRangeNav,
  renderSiteSwitcher,
  renderTrafficTab,
  sitePath,
  tabHref,
  trafficBlocks,
} from "./traffic";
import { dataStartsOn, listBlocks, renderTrafficLists } from "./traffic-lists";
import type { WatchedConfig } from "./watched";

type OkQuery = Extract<Query, { ok: true }>;

interface Tab {
  readonly markup: SafeHtml;
  readonly estimate: boolean;
}

const TAB_LABELS: Readonly<Record<TabName, string>> = {
  traffic: plain("traffic"),
  pages: plain("pages"),
  health: plain("health"),
};

function joined(tabs: readonly Tab[]): Tab {
  return {
    estimate: tabs.some((t) => t.estimate),
    markup: html`${tabs.map((t) => html`${t.markup}\n`)}`,
  };
}

/** R64, R151: three links; only the current marker and the targets differ from tab to tab. The Traffic link leaves a path view. */
function renderTabBar(
  checks: readonly Check[],
  site: string,
  query: OkQuery,
  current: TabName,
): SafeHtml {
  const status = siteStatus(checks);
  const worst = status.toCheck > 0 ? status.state : null;
  return html`<nav aria-label="Tabs">
${TABS.map((tab) => html`<a href="${tabHref(sitePath(site), { ...query, page: undefined }, tab)}"${tab === current ? html` aria-current="page"` : null}>${TAB_LABELS[tab]}${tab === "health" && worst !== null ? renderStateShape(worst, STATE_WORD[worst]) : null}</a>\n`)}</nav>`;
}

const DOWNLOAD = html`<svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true" focusable="false"><path d="M8 2v8M4.5 6.5 8 10l3.5-3.5M2.5 13.5h11" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
const LINK = html`<svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true" focusable="false"><path d="M6.5 9.5l3-3M7 4.5l1.2-1.2a2.6 2.6 0 0 1 3.7 3.7L10.7 8.2M9 11.5l-1.2 1.2a2.6 2.6 0 0 1-3.7-3.7L5.3 7.8" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/></svg>`;

/**
 * Share view: a link to the address of this page; with script it copies the address instead. R322, R323:
 * the page serves two copies, a button in the header from 700 px and a text link in the footer below it;
 * the style sheet hides the one not in use.
 */
function renderShare(path: string, query: OkQuery, where: "header" | "footer"): SafeHtml {
  const href = tabHref(path, query, query.tab);
  return where === "header"
    ? html`<a class="btn tool share" href="${href}" data-share>${LINK}<span aria-live="polite">Share view</span></a>`
    : html`<a class="share foot-only" href="${href}" data-share><span aria-live="polite">Share view</span></a>`;
}

/** R172: the same address with `format=csv`; a plain link, so it needs no script. The one-page view offers it too. Two copies as for Share view. */
function renderCsv(path: string, query: OkQuery, where: "header" | "footer"): SafeHtml {
  const href = tabHref(path, query, query.tab);
  const to = `${href}${href.includes("?") ? "&" : "?"}format=csv`;
  return where === "header"
    ? html`<a class="btn tool csv" href="${to}" download aria-label="Download CSV">${DOWNLOAD}CSV</a>`
    : html`<a class="csv foot-only" href="${to}" download aria-label="Download CSV">CSV</a>`;
}

/** R153: the banner of the Traffic tab: the worst check, only when one is rated warning or bad. */
function renderSiteBanner(
  site: string,
  query: OkQuery,
  figures: RangeFigures,
  checks: readonly Check[],
): Tab {
  const worst = worstCheck(checks);
  if (worst === null) return { markup: html``, estimate: false };
  const href = tabHref(sitePath(site), { ...query, page: undefined }, "health");
  // R351: the share is the latest 30 days' own, so it is left out for other days, which the words say.
  const shown = showsStateDays(query);
  const count = shown ? shareWords(worst.check, figures) : null;
  const more = otherChecks(checks, worst.check).length;
  const banner = { ...worst, count, href, more, window: !shown };
  return {
    markup: renderBanner(banner),
    estimate: false,
  };
}

/** R64: the views of each tab, and only those. */
function renderTab(
  store: ReportingStore,
  site: string,
  query: OkQuery,
  range: ReturnType<typeof resolveRange>,
  now: Date,
  figures: RangeFigures,
  checks: readonly Check[],
  watchedPaths: readonly WatchedConfig[],
  type: ChartType,
): Tab {
  switch (query.tab) {
    case "traffic":
      // R68: with a path the tab shows that path only.
      if (query.page !== undefined) {
        const back = tabHref(sitePath(site), query, "pages");
        const here = tabHref(sitePath(site), query, query.tab);
        return renderPathView(
          store,
          site,
          query.page,
          range,
          now,
          back,
          type,
          renderChartTypes(here, type),
        );
      }
      // R161, R162, R164: under the chart, the pages, referrers and countries, and the hours.
      return joined([
        renderSiteBanner(site, query, figures, checks),
        renderTrafficTab(store, site, range, now, query, type),
        renderTrafficLists(store, site, range, now, query),
      ]);
    case "pages": {
      // R165: the links of the list keep the range; the order is the one parameter it adds.
      const pagesHref = (order: PageOrder | undefined) => {
        return tabHref(sitePath(site), { ...query, order }, "pages");
      };
      // R287: the filter form carries the range and the order; the typed text is its own field.
      const unfiltered = tabHref(sitePath(site), { ...query, filter: undefined }, "pages");
      const fields = [...new URLSearchParams(unfiltered.split("?")[1] ?? "")].map(
        ([name, value]) => [name, value] as const,
      );
      // R287: an open list stays open when the text is cleared.
      if (query.more === true) fields.push(["more", "1"] as const);
      const ask = { order: query.order, more: query.more === true, filter: query.filter };
      return renderPagesTab(store, site, range, now, ask, {
        // R32, R72: the path view of the site with the range kept; a path goes with no measure.
        path: (path) => tabHref(sitePath(site), query, "traffic", DEFAULT_MEASURE, query, path),
        order: pagesHref,
        more: (open) => (open ? `${unfiltered}&more=1#pages` : `${unfiltered}#pages`),
        form: { action: sitePath(site), fields },
      });
    }
    case "health":
      return renderHealthTab(store, site, range, now, figures, checks, watchedPaths, query.check);
  }
}

/** R120: where the stored data begins, when that is inside the range, said on the dates line. */
function startNote(day: string | null): SafeHtml | null {
  return day === null
    ? null
    : html`<span class="starts"> · no earlier figures before ${timeDayShort(day)}</span>`;
}

function readSite(store: ReportingStore, site: string, query: OkQuery, now: Date) {
  const range = resolveRange(
    query,
    now,
    query.range === "all" || query.range === "custom" ? earliestOf(store, [site], false) : null,
  );
  // R349: one rating, over the last 30 whole days whatever the range, feeds the Health tab label, the
  // banner and the Health cards, as it feeds the overview, so they cannot disagree.
  const { figures, checks } = readState(store, site, now);
  return { range, figures, checks };
}

/**
 * R172, R173: the file of a tab, from the same range, figures and checks the page reads: the chart's
 * buckets, then each list the tab shows. The one-page view's file holds its buckets.
 */
export function renderSiteCsv(
  store: ReportingStore,
  site: string,
  query: OkQuery,
  now: Date,
  watchedPaths: readonly WatchedConfig[] = [],
): { readonly blocks: CsvBlock[]; readonly fileName: string } {
  const { range, figures, checks } = readSite(store, site, query, now);
  const blocks = (() => {
    if (query.page !== undefined) return pathBlocks(store, site, query.page, range, now);
    switch (query.tab) {
      case "traffic":
        return [
          ...trafficBlocks(store, site, range, now, query),
          ...listBlocks(store, site, range, now),
        ];
      case "pages":
        return pagesBlocks(store, site, range, now, query.order);
      case "health":
        return healthBlocks(store, site, range, now, figures, checks, watchedPaths);
    }
  })();
  // The range's first and last UTC day, which an end day or a custom range sets.
  const day = (at: Date) => at.toISOString().slice(0, 10);
  const last = new Date(Math.max(range.start.getTime(), range.end.getTime() - 1));
  return {
    blocks,
    fileName: safeFileName(
      [
        site,
        ...(query.page === undefined ? [query.tab] : ["page", query.page]),
        day(range.start),
        "to",
        day(last),
      ],
      "csv",
    ),
  };
}

export function renderSitePage(
  store: ReportingStore,
  site: string,
  query: OkQuery,
  now: Date,
  watchedPaths: readonly WatchedConfig[] = [],
  sites: readonly string[] = [site],
  type: ChartType = "bars",
): {
  readonly main: SafeHtml;
  readonly header: SafeHtml;
  /** R323: the footer row's CSV and Share view. */
  readonly controls: SafeHtml;
  readonly script: boolean;
  readonly title: string;
  /** The note the Pages tab adds to the page footer. */
  readonly note?: string;
} {
  const { range, figures, checks } = readSite(store, site, query, now);
  const tab = renderTab(store, site, query, range, now, figures, checks, watchedPaths, type);
  const here = sitePath(site);
  // The site's name is the first row of the header, so the page holds it as a heading no one sees twice;
  // the Health tab's own visible "Health" heading is its one h1.
  const ownHeading = query.tab === "health" && query.page === undefined;
  const main = html`${
    ownHeading
      ? null
      : html`<h1 class="visually-hidden">${site}</h1>
`
  }<p class="dates">${rangeDates(range)}${query.tab === "traffic" && query.page === undefined ? startNote(dataStartsOn(store, site, range)) : null}</p>
${query.tab === "traffic" && query.page === undefined ? missedHoursNote(hoursNotCollected(store, [site], range, now).missing) : null}${estimateNote(tab.estimate)}${incompleteNote(tab.markup, hoursNotCollected(store, [site], range, now))}${tab.markup}`;
  // R152, R321, R322: row one holds the mark, the switcher, the range, a divider, CSV, Share view and the theme button; row two the tabs. R323: below 700 px CSV and Share view are in the footer.
  const header = html`<header class="site-header">
${brand(`/${rangeQuery(query)}`)}
<svg class="slash" viewBox="0 0 8 16" aria-hidden="true" focusable="false"><path d="M7 1 1 15"/></svg>
${renderSiteSwitcher(site, sites, query, query.tab)}
${renderRangeNav(here, query, query.tab, now, earliestOf(store, [site], false), range, "site")}
${renderTabBar(checks, site, query, query.page === undefined ? query.tab : "pages")}
<span class="theme-sep" aria-hidden="true"></span>
${renderCsv(here, query, "header")}
${renderShare(here, query, "header")}
${themeButton(tabHref(here, query, query.tab), false)}</header>`;
  const controls = html`${renderCsv(here, query, "footer")}
${renderShare(here, query, "footer")}
`;
  // R151: each tab has a title of its own ("Health · example.com"); a page of the site names its path.
  const title =
    query.page === undefined ? `${TAB_LABELS[query.tab]} · ${site}` : `${site}: ${query.page}`;
  const onList = query.tab === "pages" && query.page === undefined;
  return { main, header, controls, script: true, title, ...(onList ? { note: PAGES_FOOT } : {}) };
}
