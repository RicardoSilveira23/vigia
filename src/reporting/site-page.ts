// A site page: a header of two rows (mark, site switcher, range presets and steps; the three tabs and
// Share view), then the dates line and the one tab rendered per request (R64, R67, R72, R76, R151,
// R152). Only reads.

import { renderBanner } from "./banner";
import { readFigures } from "./check-figures";
import {
  type Check,
  type RangeFigures,
  rateChecks,
  STATE_WORD,
  siteStatus,
  worstCheck,
} from "./checks";
import { timeDayShort } from "./dates";
import { html, type SafeHtml } from "./escape";
import { renderHealthTab, shareWords } from "./health";
import { brand, themeButton } from "./layout";
import { PAGES_FOOT, renderPagesTab } from "./pages-list";
import { renderPathView } from "./path-view";
import { resolveRange } from "./range";
import type { ReportingStore } from "./read-store";
import { DEFAULT_MEASURE, type PageOrder, type Query, TABS, type TabName } from "./rules";
import { renderStateShape } from "./state-mark";
import { plain } from "./terms";
import {
  earliestOf,
  estimateNote,
  rangeDates,
  rangeQuery,
  renderRangeNav,
  renderSiteSwitcher,
  renderTrafficTab,
  sitePath,
  tabHref,
} from "./traffic";
import { dataStartsOn, renderTrafficLists } from "./traffic-lists";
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

const SHARE_ICON = html`<svg viewBox="0 0 14 14" width="14" height="14" aria-hidden="true" focusable="false"><g fill="none" stroke="currentColor" stroke-width="1.2"><path d="M5.5 7.5l3.5-3M5.5 6.5l3.5 3"/><circle cx="4" cy="7" r="1.8"/><circle cx="10.5" cy="3.8" r="1.8"/><circle cx="10.5" cy="10.2" r="1.8"/></g></svg>`;

/** Share view: a link to the address of this page; with script it copies the address instead. */
function renderShare(path: string, query: OkQuery): SafeHtml {
  return html`<a class="btn share" href="${tabHref(path, query, query.tab)}" data-share>${SHARE_ICON}<span aria-live="polite">Share view</span></a>`;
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
  const count = shareWords(worst.check, figures);
  const banner = { ...worst, count, href };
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
): Tab {
  switch (query.tab) {
    case "traffic":
      // R68: with a path the tab shows that path only.
      if (query.page !== undefined) {
        const back = tabHref(sitePath(site), query, "pages");
        return renderPathView(store, site, query.page, range, now, back);
      }
      // R161, R162, R164: under the chart, the pages, referrers and countries, and the hours.
      return joined([
        renderSiteBanner(site, query, figures, checks),
        renderTrafficTab(store, site, range, now, query),
        renderTrafficLists(store, site, range, now, query),
      ]);
    case "pages": {
      // R165: the links of the list keep the range; the order is the one parameter it adds.
      const pagesHref = (order: PageOrder | undefined) => {
        return tabHref(sitePath(site), { ...query, order }, "pages");
      };
      return renderPagesTab(store, site, range, now, query.order, {
        // R32, R72: the path view of the site with the range kept; a path goes with no measure.
        path: (path) => tabHref(sitePath(site), query, "traffic", DEFAULT_MEASURE, query, path),
        order: pagesHref,
      });
    }
    case "health":
      return renderHealthTab(store, site, range, now, figures, checks, watchedPaths);
  }
}

/** R120: where the stored data begins, when that is inside the range, said on the dates line. */
function startNote(day: string | null): SafeHtml | null {
  return day === null
    ? null
    : html`<span class="starts"> · no earlier data before ${timeDayShort(day)}</span>`;
}

export function renderSitePage(
  store: ReportingStore,
  site: string,
  query: OkQuery,
  now: Date,
  watchedPaths: readonly WatchedConfig[] = [],
  sites: readonly string[] = [site],
): {
  readonly main: SafeHtml;
  readonly header: SafeHtml;
  readonly script: boolean;
  readonly title: string;
  /** The note the Pages tab adds to the page footer. */
  readonly note?: string;
} {
  const range = resolveRange(
    query,
    now,
    query.range === "all" || query.range === "custom" ? earliestOf(store, [site], false) : null,
  );
  // One rating feeds the Health tab label and the Health cards, as it feeds the
  // overview, so they cannot disagree (R58).
  const figures = readFigures(store, site, range, now);
  const checks = rateChecks(figures);
  const tab = renderTab(store, site, query, range, now, figures, checks, watchedPaths);
  const here = sitePath(site);
  // The site's name is the first row of the header, so the page holds it as a heading no one sees twice.
  const main = html`<h1 class="visually-hidden">${site}</h1>
<p class="dates">${rangeDates(range)}${query.tab === "traffic" && query.page === undefined ? startNote(dataStartsOn(store, site, range)) : null}</p>
${estimateNote(tab.estimate)}${tab.markup}`;
  // R152: row one holds the mark, the switcher and the range; row two the tabs and Share view.
  const header = html`<header class="site-header">
${brand(`/${rangeQuery(query)}`)}
<svg class="slash" viewBox="0 0 8 16" aria-hidden="true" focusable="false"><path d="M7 1 1 15"/></svg>
${renderSiteSwitcher(site, sites, query, query.tab)}
${renderRangeNav(here, query, query.tab, now, earliestOf(store, [site], false), range, "site")}
${themeButton(tabHref(here, query, query.tab))}${renderTabBar(checks, site, query, query.page === undefined ? query.tab : "pages")}
${renderShare(here, query)}
</header>`;
  const title = query.page === undefined ? site : `${site}: ${query.page}`;
  const onList = query.tab === "pages" && query.page === undefined;
  return { main, header, script: true, title, ...(onList ? { note: PAGES_FOOT } : {}) };
}
