// A site page: the breadcrumb, the title, the range, one status line and four tabs, of which one
// is rendered per request (R63, R64, R67, R72, R76). Only reads.
import { renderBlocked, renderClients } from "./bots";
import { renderBreakdowns, renderCoverage } from "./breakdowns";
import { readFigures } from "./check-figures";
import {
  ALL_CLEAR,
  type Check,
  NOT_MEASURED,
  type RangeFigures,
  rateChecks,
  STATE_WORD,
  siteStatus,
} from "./checks";
import { renderErrors } from "./errors";
import { html, type SafeHtml } from "./escape";
import { renderHealthCards } from "./health";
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
  visitors: plain("visitors"),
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

/**
 * R63, R95: "N to check" and the names of the checks rated warning or bad, or "All clear" and the
 * count of checks rated and of checks not measured.
 */
function renderStatusLine(checks: readonly Check[], healthHref: string): SafeHtml {
  const status = siteStatus(checks);
  if (status.state === null) {
    return html`<p class="status-line"><span>${NOT_MEASURED}</span></p>`;
  }
  if (status.toCheck > 0) {
    const names = checks
      .filter((c) => c.rating === "warn" || c.rating === "bad")
      .map((c) => c.label)
      .join(", ");
    return html`<p class="status-line"><a href="${healthHref}">${renderStateMark(status.state, `${STATE_WORD[status.state]}, `, false)}<strong>${status.toCheck} to check:</strong> ${names}</a></p>`;
  }
  const rated = checks.filter((c) => c.rating !== "none").length;
  const unmeasured = checks.length - rated;
  return html`<p class="status-line"><span>${renderStateMark("good", `${STATE_WORD.good}, `, false)}<strong>${ALL_CLEAR}:</strong> ${rated} ${rated === 1 ? "check" : "checks"} rated, ${unmeasured} ${NOT_MEASURED.toLowerCase()}</span></p>`;
}

/** R64, R67, R72, R76: four links; only the current marker and the targets differ from tab to tab. */
function renderTabBar(
  checks: readonly Check[],
  site: string,
  query: OkQuery,
  current: TabName,
): SafeHtml {
  const status = siteStatus(checks);
  const worst = status.toCheck > 0 ? status.state : null;
  return html`<nav aria-label="Tabs">
${TABS.map((tab) => html`<a href="${tabHref(sitePath(site), query, tab)}"${tab === current ? html` aria-current="page"` : null}>${TAB_LABELS[tab]}${tab === "health" && worst !== null ? renderStateMark(worst, `, ${STATE_WORD[worst]}, ${status.toCheck} to check`, false) : null}</a>\n`)}</nav>`;
}

/** R68: all sites, the site and, with a path, the path itself; the site link drops the path and keeps the rest. */
function renderBreadcrumb(site: string, query: OkQuery): SafeHtml {
  const all = html`<a href="/${rangeQuery(query)}">${plain("allSites")}</a>`;
  if (query.page === undefined) return html`<nav aria-label="Breadcrumb">${all}</nav>`;
  const here = tabHref(sitePath(site), { ...query, page: undefined }, "traffic");
  return html`<nav aria-label="Breadcrumb">${all}<span class="sep" aria-hidden="true">/</span><a href="${here}">${site}</a><span class="sep" aria-hidden="true">/</span><span class="crumb" aria-current="page">${query.page}</span></nav>`;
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
      return query.page === undefined
        ? renderTrafficTab(store, site, range, now, query)
        : renderPathView(store, site, query.page, range, now);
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
    case "visitors":
      return joined([
        coverage(range, now),
        renderBreakdowns(store, site, range, now, ["referrers", "countries"]),
        renderClients(store, site, range, now),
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
): { readonly main: SafeHtml; readonly script: boolean; readonly title: string } {
  const range = resolveRange(
    query,
    now,
    query.range === "all" || query.range === "custom" ? earliestOf(store, [site], false) : null,
  );
  // One rating feeds the status line, the Health tab label and the Health cards, as it feeds the
  // overview, so they cannot disagree (R58).
  const figures = readFigures(store, site, range, now);
  const checks = rateChecks(figures);
  const tab = renderTab(store, site, query, range, now, figures, checks, watchedPaths);
  const here = sitePath(site);
  const main = html`${renderBreadcrumb(site, query)}
<h1>${site}</h1>
<p class="dates">${rangeDates(range)}</p>
${renderRangeNav(here, query, query.tab, now, earliestOf(store, [site], false))}
${renderStatusLine(checks, tabHref(here, query, "health"))}
${renderTabBar(checks, site, query, query.tab)}
${estimateNote(tab.estimate)}${tab.markup}`;
  const title = query.page === undefined ? site : `${site}: ${query.page}`;
  return { main, script: true, title };
}
