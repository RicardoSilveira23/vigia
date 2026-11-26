// A site page: a one-row header (mark, site switcher, range presets and steps), the title and three
// tabs, of which one is rendered per request (R64, R67, R72, R76, R151, R152). Only reads.

import { bannerTerms, renderBanner } from "./banner";
import { renderBlocked, renderClients } from "./bots";
import { renderBreakdowns, renderCoverage } from "./breakdowns";
import { readFigures } from "./check-figures";
import {
  type Check,
  type RangeFigures,
  rateChecks,
  STATE_WORD,
  siteStatus,
  worstCheck,
} from "./checks";
import { renderErrors } from "./errors";
import { html, type SafeHtml } from "./escape";
import { renderExplain } from "./explain";
import { renderHealthCards, shareWords } from "./health";
import { brand } from "./layout";
import { renderPathView } from "./path-view";
import { resolveRange } from "./range";
import type { ReportingStore } from "./read-store";
import { DEFAULT_MEASURE, type Query, TABS, type TabName } from "./rules";
import { renderSpeed } from "./speed";
import { renderStateMark } from "./state-mark";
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
import { renderWatched, type WatchedConfig } from "./watched";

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

/** R97: the one line of a tab on which days its lists cover; nothing when they cover the range. */
function coverage(range: ReturnType<typeof resolveRange>, now: Date): Tab {
  return { markup: renderCoverage(range, now) ?? html``, estimate: false };
}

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
${TABS.map((tab) => html`<a href="${tabHref(sitePath(site), { ...query, page: undefined }, tab)}"${tab === current ? html` aria-current="page"` : null}>${TAB_LABELS[tab]}${tab === "health" && worst !== null ? renderStateMark(worst, `, ${STATE_WORD[worst]}, ${status.toCheck} to check`, false) : null}</a>\n`)}</nav>`;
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
    markup: html`${renderBanner(banner)}${renderExplain(bannerTerms(banner))}`,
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
      if (query.page !== undefined) return renderPathView(store, site, query.page, range, now);
      // R151: until the lists move into Traffic, the former Visitors lists follow its figures.
      return joined([
        renderSiteBanner(site, query, figures, checks),
        renderTrafficTab(store, site, range, now, query),
        coverage(range, now),
        renderBreakdowns(store, site, range, now, ["referrers", "countries"]),
        renderClients(store, site, range, now),
      ]);
    case "pages":
      return joined([
        coverage(range, now),
        renderBreakdowns(
          store,
          site,
          range,
          now,
          ["pages"],
          (path) =>
            // R32, R72: the path view of the site with the range kept; a path goes with no measure.
            tabHref(sitePath(site), query, "traffic", DEFAULT_MEASURE, query, path),
          TAB_LABELS.pages,
        ),
        renderWatched(store, site, range, now, watchedPaths),
      ]);
    case "health":
      return joined([
        { markup: renderHealthCards(store, site, range, now, figures, checks), estimate: false },
        coverage(range, now),
        renderErrors(store, site, range, now),
        renderBlocked(store, site, range, now),
        renderSpeed(store, site, range, now),
      ]);
  }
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
  const main = html`<h1>${site}</h1>
<p class="dates">${rangeDates(range)}</p>
${renderTabBar(checks, site, query, query.tab)}
${estimateNote(tab.estimate)}${tab.markup}`;
  // R152: one row, the mark, the switcher and the range; the custom dates sit in a disclosure under it.
  const header = html`<header class="site-header">
${brand(`/${rangeQuery(query)}`)}
${renderSiteSwitcher(site, sites, query, query.tab)}
${renderRangeNav(here, query, query.tab, now, earliestOf(store, [site], false), true)}
</header>`;
  const title = query.page === undefined ? site : `${site}: ${query.page}`;
  return { main, header, script: true, title };
}
