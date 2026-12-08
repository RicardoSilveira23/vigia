// The Pages tab (R278, R107): every page ranked, 10 rows and a link to the rest (R287), a filter the
// server answers and a choice of order. Rank and share are not columns: the share is the bar behind the name (R278) and both stay in the CSV. Only reads.

import { dayIso } from "../collection/store";
import { DAY_MS } from "../collection/window";
import {
  datasetUnavailable,
  dayWindow,
  NO_DATA_NOTE,
  NO_PRECEDING,
  PAGES_SPEC,
  UNAVAILABLE_NOTE,
} from "./breakdowns";
import { rowFigure, widthClass } from "./card";
import { renderChange } from "./change-mark";
import { type CsvBlock, round } from "./csv";
import { timeDay } from "./dates";
import { html, type SafeHtml } from "./escape";
import {
  type Comparison,
  compareSite,
  estimateOf,
  markedChange,
  type PathSum,
  partialOf,
  sumsOf,
} from "./path-changes";
import type { ResolvedRange } from "./range";
import {
  type BreakdownResult,
  type BreakdownSpec,
  type ReportingStore,
  rankingSource,
} from "./read-store";
import { renderRowTrend, type TrendUnit, trendUnit } from "./row-trend";
import { isPagePath, MAX_PAGE_LENGTH, type PageOrder } from "./rules";
import { formatNumber, type Point } from "./series";
import { plain } from "./terms";
import { siteChangeOf } from "./traffic";

/** The mark of a "Show more" row: a chevron that points down while closed and up while open. */
export const CHEVRON = html`<svg class="chev" viewBox="0 0 10 10" width="10" height="10" aria-hidden="true" focusable="false"><path d="M2 3.5l3 3 3-3"/></svg>`;

/** R107: the list shows this many rows before its control. */
export const SHOWN_PAGES = 10;

/**
 * R165: the pages listed: the most viewed up to the size of one day's stored list, which is what a
 * day can name; the rest, with the stored "other" rows, are in the total and the shares only.
 */
export const LIST_LIMIT = 200;

export const LIST_SPEC: BreakdownSpec = { ...PAGES_SPEC, limit: LIST_LIMIT };

export const NO_PAGE_MATCH = "No page matches";
export const PAGES_FOOT =
  "Page views of HTML pages answered successfully. A page outside a day's top 200 is not listed for that day.";

/** The heading of the trend column: the length of the range in days ("30 days"). */
function rangeLabel(range: ResolvedRange): string {
  const days = Math.max(1, Math.round((range.end.getTime() - range.start.getTime()) / DAY_MS));
  return `${days} ${days === 1 ? "day" : "days"}`;
}

/** The ranking list of the site's pages over the days of a window. */
export interface Listing {
  readonly result: BreakdownResult;
  /** The stored list that ranks it; null when neither source holds a complete day. */
  readonly source: string | null;
  /** The page views of each listed page, most first; null where the ranking list does not hold it. */
  readonly rows: readonly { readonly path: string; readonly views: number }[];
  /** Every page view of the ranking list, the stored "other" row included. */
  readonly total: number;
  /** R41, R39: the ranking list rests on a sampled day, or leaves a due day out. */
  readonly estimate: boolean;
  readonly partial: boolean;
}

/** The pages of the site over the days of the window, with the figure that ranks them. */
export function readListing(
  store: ReportingStore,
  site: string,
  window: { readonly from: string; readonly to: string; readonly due: number },
): Listing {
  const result = store.breakdown(site, window.from, window.to, LIST_SPEC);
  const source = rankingSource(LIST_SPEC, result.edge, result.browser);
  const byEdge = source !== null && source === LIST_SPEC.edge;
  const days = byEdge ? result.edge : result.browser;
  const pick = (edge: number | null, browser: number | null) => (byEdge ? edge : browser);
  // Only a page with page views in the range is a row: one the ranking list does not hold is not listed.
  const rows = result.rows.flatMap((r) => {
    const views = pick(r.edge, r.browser);
    return views === null ? [] : [{ path: r.value, views }];
  });
  const other = result.other === null ? 0 : (pick(result.other.edge, result.other.browser) ?? 0);
  return {
    result,
    source,
    rows,
    total: rows.reduce((sum, r) => sum + r.views, other),
    estimate: source !== null && days.sampled,
    partial: source !== null && days.complete < window.due,
  };
}

export interface PagesLinks {
  /** The path view of a path, the range kept. */
  readonly path: (path: string) => string;
  /** The Pages tab in an order, the range kept. */
  readonly order: (order: PageOrder | undefined) => string;
  /** R287: the Pages tab with every row (true) or the first ten (false), order and range kept. */
  readonly more: (open: boolean) => string;
  /** R287: where the filter form goes, and the parameters it carries besides the typed text. */
  readonly form: {
    readonly action: string;
    readonly fields: readonly (readonly [string, string])[];
  };
}

/** R287: what the address asks of the list: its order, every row or the first ten, and a text that narrows it. */
export interface PagesAsk {
  readonly order: PageOrder | undefined;
  readonly more: boolean;
  readonly filter: string | undefined;
}

/** R287: the rows whose path holds the text, in any case; every row without a text. */
export function matching<T extends { readonly path: string }>(
  rows: readonly T[],
  filter: string | undefined,
): readonly T[] {
  if (filter === undefined) return rows;
  const needle = filter.toLowerCase();
  return rows.filter((r) => r.path.toLowerCase().includes(needle));
}

const SEARCH_ICON = html`<svg viewBox="0 0 14 14" width="14" height="14" aria-hidden="true" focusable="false"><g fill="none" stroke="currentColor" stroke-width="1.4"><circle cx="6" cy="6" r="4.2"/><path d="M9.2 9.2 12.5 12.5"/></g></svg>`;

/** R287: the filter, a form the server answers; the script sends it as the text is typed. */
function filterForm(filter: string | undefined, links: PagesLinks): SafeHtml {
  return html`<form class="field" role="search" method="get" action="${links.form.action}" data-filter>
${links.form.fields.map(
  ([name, value]) => html`<input type="hidden" name="${name}" value="${value}">
`,
)}${SEARCH_ICON}<label class="visually-hidden" for="page-filter">Filter pages</label><input type="search" id="page-filter" name="filter" placeholder="Filter pages" autocomplete="off" maxlength="${String(MAX_PAGE_LENGTH)}" value="${filter ?? ""}">
</form>
`;
}

interface Row {
  readonly rank: number;
  readonly path: string;
  readonly views: number;
  readonly now: number;
  readonly before: number;
  readonly change: SafeHtml;
  /** The size of the change for the "most changed" order; null when the page is in one range only. */
  readonly size: number | null;
}

/** R168: the row's trend: one point per whole day of the window, from the ranking list's stored days. */
function trendOf(
  days: ReadonlyMap<string, number> | undefined,
  path: string,
  window: { readonly from: string; readonly to: string },
  unit: TrendUnit,
): SafeHtml {
  const points: Point[] = [];
  for (
    let at = Date.parse(`${window.from}T00:00:00Z`);
    at < Date.parse(`${window.to}T00:00:00Z`);
    at += DAY_MS
  ) {
    const key = dayIso(new Date(at));
    points.push({
      key,
      label: key,
      value: days?.get(key) ?? null,
      estimate: false,
      partial: false,
      pending: false,
    });
  }
  return renderRowTrend({ title: `${plain("pageViews")} per ${unit} for ${path}`, unit, points });
}

/** The change cells of the rows, or the words that stand in for them. */
function changesOf(
  store: ReportingStore,
  site: string,
  range: ResolvedRange,
  window: { readonly from: string; readonly to: string; readonly due: number },
  listing: Listing,
): {
  readonly comparison: Comparison;
  readonly sums: ReadonlyMap<string, PathSum>;
} {
  const comparison = compareSite(store, site, range, PAGES_SPEC, window);
  const sums =
    typeof comparison === "string"
      ? new Map<string, PathSum>()
      : sumsOf(
          store,
          site,
          comparison,
          listing.rows.map((r) => r.path),
        );
  return { comparison, sums };
}

function rowsOf(
  store: ReportingStore,
  site: string,
  range: ResolvedRange,
  window: { readonly from: string; readonly to: string; readonly due: number },
  listing: Listing,
  clock: Date,
): { readonly rows: Row[]; readonly comparison: Comparison } {
  const { comparison, sums } = changesOf(store, site, range, window, listing);
  // R263: a row takes a colour only when it differs from its site's own change in page views.
  const siteChange = siteChangeOf(store, site, range, clock);
  const rows = listing.rows.map((r, i) => {
    if (typeof comparison === "string") {
      const words = comparison === "no-preceding" ? NO_PRECEDING : "no earlier data";
      return {
        rank: i + 1,
        path: r.path,
        views: r.views,
        now: r.views,
        before: 0,
        change: renderChange(words),
        size: null,
      };
    }
    const sum = sums.get(r.path);
    const [now, before] = [sum?.now ?? 0, sum?.before ?? 0];
    const change = markedChange(comparison, now, before, listing.partial, siteChange);
    const both = now > 0 && before > 0;
    return {
      rank: i + 1,
      path: r.path,
      views: r.views,
      now,
      before,
      change,
      size: both ? Math.abs(((now - before) / before) * 100) : null,
    };
  });
  return { rows, comparison };
}

/** R168, R287: the trends of the rows sent, from one read of their days, whatever their number. */
function trendsOf(
  store: ReportingStore,
  site: string,
  range: ResolvedRange,
  window: { readonly from: string; readonly to: string },
  listing: Listing,
  paths: readonly string[],
): ReadonlyMap<string, SafeHtml> {
  const daysOf =
    listing.source === null || paths.length === 0
      ? new Map<string, Map<string, number>>()
      : store.valueDaysMany(site, listing.source, paths, window.from, window.to);
  const unit: TrendUnit = trendUnit(range) === "hour" ? "day" : trendUnit(range);
  return new Map(paths.map((path) => [path, trendOf(daysOf.get(path), path, window, unit)]));
}

/** R165: "most changed": the largest absolute change first among pages in both ranges, the rest after in view order. */
export function byChange<T extends { readonly rank: number; readonly size: number | null }>(
  rows: readonly T[],
): T[] {
  return [...rows].sort((a, b) => {
    if (a.size !== null && b.size !== null) return b.size - a.size || a.rank - b.rank;
    if (a.size !== null) return -1;
    if (b.size !== null) return 1;
    return a.rank - b.rank;
  });
}

/** R277: what the heading states, and what the CSV carries beside the rows. */
export interface PagesHeading {
  /** The listed pages. */
  readonly pages: number;
  /** Their page views: the rows added up, the stored "other" rows left out. */
  readonly views: number;
  /** The last whole UTC day the figures count. */
  readonly lastDay: string;
  /** The site's own page views over the same days, or null when no hour of them is stored. */
  readonly siteViews: number | null;
}

export function pagesHeading(
  store: ReportingStore,
  site: string,
  window: { readonly from: string; readonly to: string },
  listing: Listing,
): PagesHeading {
  const total = store.hourlyTotal(
    site,
    new Date(`${window.from}T00:00:00Z`),
    new Date(`${window.to}T00:00:00Z`),
  );
  return {
    pages: listing.rows.length,
    views: listing.rows.reduce((sum, r) => sum + r.views, 0),
    lastDay: dayIso(new Date(Date.parse(`${window.to}T00:00:00Z`) - DAY_MS)),
    siteViews: total === null ? null : total.pageViews,
  };
}

function renderRow(
  row: Row,
  trend: SafeHtml | undefined,
  listing: Listing,
  largest: number,
  links: PagesLinks,
): SafeHtml {
  // R278: the share of the site is the bar behind the name, as wide as the row's share of the top row.
  const inner = html`<span class="c-path share-name"><i class="${widthClass(row.views, largest)}"></i><span class="trunc">${row.path}</span></span>
<span class="c-series">${trend ?? null}</span>
${rowFigure({ cls: "c-views", label: plain("pageViews"), value: row.views, estimate: listing.estimate, partial: listing.partial })}
<span class="c-change"><span class="visually-hidden">${plain("change")}: </span>${row.change}</span>
`;
  // R52: a stored value no address can carry is shown as text, not linked.
  return isPagePath(row.path)
    ? html`<li><a class="page-row" href="${links.path(row.path)}">
${inner}</a></li>
`
    : html`<li><div class="page-row">
${inner}</div></li>
`;
}

function orderControl(order: PageOrder | undefined, links: PagesLinks): SafeHtml {
  const choices = [
    { label: "Most viewed", value: undefined },
    { label: "Most changed", value: "changed" },
  ] as const;
  return html`<nav class="segmented" aria-label="Order of pages">
${choices.map((c) => html`<a href="${links.order(c.value)}"${c.value === order ? html` aria-current="true"` : null}>${c.label}</a>\n`)}</nav>`;
}

/**
 * R165, R107, R287: the Pages tab. The first ten rows are sent; a link row names the count of the
 * others and asks for them (`more=1`), and a link back asks for ten again. The filter is a form the
 * server answers with every matching row; the script sends it as the text is typed.
 */
export function renderPagesTab(
  store: ReportingStore,
  site: string,
  range: ResolvedRange,
  now: Date,
  ask: PagesAsk,
  links: PagesLinks,
): { readonly markup: SafeHtml; readonly estimate: boolean } {
  const { order } = ask;
  const window = dayWindow(range, now);
  const wrap = (body: SafeHtml | readonly SafeHtml[]) =>
    html`<section id="pages">
${body}</section>`;
  if (window.due === 0) {
    return {
      estimate: false,
      markup: wrap(
        html`<p>No whole UTC day of this range has ended yet, so the list holds no figures.</p>
`,
      ),
    };
  }
  const listing = readListing(store, site, window);
  const { result } = listing;
  const [hasEdge, hasBrowser] = [result.edge.complete > 0, result.browser.complete > 0];
  const unavailable = (dataset: string) => datasetUnavailable(store, dataset, site, true);
  const notes: string[] = [];
  if (!hasEdge && !hasBrowser) {
    notes.push(
      unavailable("browser_paths") || unavailable("daily_paths") ? UNAVAILABLE_NOTE : NO_DATA_NOTE,
    );
    return { estimate: false, markup: wrap(notes.map((n) => html`<p>${n}</p>\n`)) };
  }
  if (!hasEdge && unavailable("daily_paths")) {
    notes.push(`${UNAVAILABLE_NOTE} (figures counted by Cloudflare)`);
  }
  if (!hasBrowser && unavailable("browser_paths")) {
    notes.push(`${UNAVAILABLE_NOTE} (figures counted in readers' browsers)`);
  }
  for (const [days, name] of [
    [result.edge, "Cloudflare"],
    [result.browser, "browser"],
  ] as const) {
    if (days.complete > 0 && days.complete < window.due) {
      notes.push(
        `Incomplete: ${name} data covers ${days.complete} of ${window.due} whole days of this range.`,
      );
    }
  }
  if (listing.rows.length === 0) {
    return {
      estimate: false,
      markup: wrap([...notes, NO_DATA_NOTE].map((n) => html`<p>${n}</p>\n`)),
    };
  }
  const { rows, comparison } = rowsOf(store, site, range, window, listing, now);
  const estimate = listing.estimate || (typeof comparison !== "string" && estimateOf(comparison));
  const ordered = order === "changed" ? byChange(rows) : rows;
  const found = matching(ordered, ask.filter);
  // R287: a narrowed list shows every match; otherwise ten rows, or every row when asked.
  const shown = ask.filter !== undefined || ask.more ? found : found.slice(0, SHOWN_PAGES);
  const rest = ask.filter === undefined ? ordered.length - SHOWN_PAGES : 0;
  const heading = pagesHeading(store, site, window, listing);
  const largest = Math.max(...rows.map((r) => r.views));
  const trends = trendsOf(
    store,
    site,
    range,
    window,
    listing,
    shown.map((r) => r.path),
  );
  const draw = (list: readonly Row[]) =>
    list.map((r) => renderRow(r, trends.get(r.path), listing, largest, links));
  const tilde = listing.estimate ? "~" : "";
  const unit = html`<span class="unit">${tilde}${formatNumber(heading.views)} page views on listed pages</span>`;
  const own =
    heading.siteViews === null
      ? null
      : ` · the site had ${formatNumber(heading.siteViews)} page views in all`;
  const body = html`<div class="page-head">
<div class="page-title">
<h2>${formatNumber(rows.length)} ${rows.length === 1 ? "page" : "pages"} ${unit}</h2>
<p class="meta">Complete days only, to ${timeDay(heading.lastDay)}${own}</p>
</div>
<div class="page-tools">
${filterForm(ask.filter, links)}${orderControl(order, links)}</div>
</div>
${notes.map((n) => html`<p>${n}</p>\n`)}<div class="card pages rows-end" data-pages>
<div class="page-row page-cap col-head" aria-hidden="true"><span>Page</span><span class="c-series">${rangeLabel(range)}</span><span class="c-views">Views</span><span class="c-change">${plain("change")}</span></div>
<ol class="page-rows">
${draw(shown)}</ol>
${
  rest <= 0
    ? null
    : ask.more
      ? html`<a class="more-row open" href="${links.more(false)}">Show fewer${CHEVRON}</a>
`
      : html`<a class="more-row" href="${links.more(true)}">Show ${formatNumber(rest)} more ${rest === 1 ? "page" : "pages"}${CHEVRON}</a>
`
}<p class="no-match" role="status"${found.length > 0 ? html` hidden` : null}>${NO_PAGE_MATCH}</p>
</div>
`;
  return { estimate, markup: wrap(body) };
}

/**
 * R173: the Pages tab as the CSV writes it, from the same listing and the same changes: every listed
 * page in the order the tab shows, with the page views of the range and of the range before.
 */
export function pagesBlocks(
  store: ReportingStore,
  site: string,
  range: ResolvedRange,
  now: Date,
  order: PageOrder | undefined,
): CsvBlock[] {
  const window = dayWindow(range, now);
  const block = (rows: CsvBlock["rows"], heading: CsvBlock[] = []): CsvBlock[] => [
    {
      title: "Pages",
      header: [
        "rank",
        "path",
        "page_views",
        "estimate",
        "partial",
        "paired_now",
        "paired_before",
        "change_estimate",
        "change_partial",
        "share_percent",
      ],
      rows,
    },
    ...heading,
  ];
  if (window.due === 0) return block([]);
  const listing = readListing(store, site, window);
  if (listing.rows.length === 0) return block([]);
  const { rows, comparison } = rowsOf(store, site, range, window, listing, now);
  const shown = order === "changed" ? byChange(rows) : rows;
  const paired = typeof comparison !== "string";
  const yes = (flag: boolean) => (flag ? 1 : null);
  const head = pagesHeading(store, site, window, listing);
  return block(
    shown.map((r) => [
      r.rank,
      r.path,
      r.views,
      yes(listing.estimate),
      yes(listing.partial),
      paired ? r.now : null,
      paired ? r.before : null,
      paired ? yes(estimateOf(comparison)) : null,
      paired ? yes(partialOf(comparison)) : null,
      listing.total === 0 ? null : round((r.views / listing.total) * 100, 1),
    ]),
    // R277: the figures of the heading.
    [
      {
        title: "Pages heading",
        header: ["listed_pages", "listed_page_views", "last_complete_day", "site_page_views"],
        rows: [[head.pages, head.views, head.lastDay, head.siteViews]],
      },
    ],
  );
}
