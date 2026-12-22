// The figures of each screen, read from the store. Reads only (reporting never writes).

import type { DayFigures, Dimension, Site, Store } from "../../store";
import { addedDay, type Range, type RangeLength, rangeAt, rangeBefore, todayIn } from "../dates";
import { capRows, mostNewVisits, namedRows, OTHER, type Row, sortRows } from "./lists";

/** The most rows a site's pages list holds (R64); past it, pages fold into Other. */
export const MAX_PAGE_ROWS = 100;
/** The most rows each breakdown list holds; past it, names fold into Other. */
export const MAX_LIST_ROWS = 100;

import { isCounted, type Series, series, sumDays } from "./series";

/** What every query needs: the store, the instance's time zone (R24) and the time now. */
export interface QueryContext {
  readonly store: Store;
  readonly timeZone: string;
  /** Epoch milliseconds; from the clock, or fixed in tests. */
  readonly now: number;
}

/** Which range to read: its length and how many whole ranges back from today (R40). */
export interface RangeChoice {
  readonly length: RangeLength;
  readonly back?: number;
}

export interface SiteSummary {
  readonly site: Site;
  readonly series: Series;
  /** The site with the largest rise in visits over the range before (R57). */
  readonly mostNewVisits: boolean;
}

export interface HomeView {
  readonly today: string;
  readonly range: Range;
  /** All sites added together, day by day. */
  readonly total: Series;
  /** Sorted by visits, then host. */
  readonly sites: readonly SiteSummary[];
}

export interface PageRow extends Row {
  /** The page's stored title; null when it has none. */
  readonly title: string | null;
  /** The page with the largest rise in visits over the range before (R57). */
  readonly mostNewVisits: boolean;
  /** The page's own bars and change over the range, for its row's plot; null for an Other row
   * that folds pages past the list's limit (its figures are not one page's). */
  readonly series: Series | null;
}

/** The dimensions listed under a site's pages (R64), in screen order. */
export const LIST_DIMENSIONS = [
  "referrer",
  "campaign",
  "country",
  "size",
  "browser",
  "system",
] as const satisfies readonly Dimension[];
export type ListDimension = (typeof LIST_DIMENSIONS)[number];

export interface SiteView {
  readonly today: string;
  readonly range: Range;
  readonly site: Site;
  readonly series: Series;
  /** Sorted by visits, then path, Other last (R44), at most MAX_PAGE_ROWS; empty when no day is counted. */
  readonly pages: readonly PageRow[];
  /**
   * Each breakdown, sorted like pages, at most MAX_LIST_ROWS rows. No referrer is the row Direct; no campaign is left out,
   * so campaign rows add up to the visits that came with a campaign, not to the total.
   */
  readonly lists: { readonly [D in ListDimension]: readonly Row[] };
}

export interface PageView {
  readonly today: string;
  readonly range: Range;
  readonly site: Site;
  readonly page: string;
  readonly title: string | null;
  /** The page's visits and page views over the range (R45). */
  readonly series: Series;
}

interface Window {
  readonly today: string;
  readonly range: Range;
  readonly before: Range;
}

function windowOf(context: QueryContext, choice: RangeChoice): Window {
  const today = todayIn(context.now, context.timeZone);
  const range = rangeAt(choice.length, today, choice.back ?? 0);
  return { today, range, before: rangeBefore(range, today) };
}

function laterOf(a: string, b: string): string {
  return a > b ? a : b;
}

/** Day totals over the range before and the range, in one read; days before `first` left out. */
function readDays(
  context: QueryContext,
  siteId: number,
  window: Window,
  first: string,
  page?: string,
): DayFigures[] {
  const from = laterOf(window.before.from, first);
  if (from > window.range.to) return [];
  const range = { siteId, from, to: window.range.to };
  return page === undefined
    ? context.store.days(range)
    : context.store.days(range, { dimension: "page", name: page });
}

function findSite(context: QueryContext, siteId: number): Site | null {
  return context.store.sites().find((site) => site.id === siteId) ?? null;
}

/** Home: every site's series and the all-sites total over one range. */
export function homeView(context: QueryContext, choice: RangeChoice): HomeView {
  const window = windowOf(context, choice);
  const read = context.store.sites().map((site) => {
    const first = addedDay(site.addedAt, context.timeZone);
    const days = readDays(context, site.id, window, first);
    return { site, first, days, series: series(window.range, days, window.before, days, first) };
  });

  const firsts = read.map((entry) => entry.first).sort();
  const earliest = firsts[0] ?? null;
  const all = sumDays(read.map((entry) => entry.days));
  const total = series(window.range, all, window.before, all, earliest);

  const now = new Map<string, number>();
  const before = new Map<string, number>();
  for (const entry of read) {
    if (entry.series.previousVisits === null || entry.series.visits === null) continue;
    now.set(entry.site.host, entry.series.visits);
    before.set(entry.site.host, entry.series.previousVisits);
  }
  const marked = mostNewVisits(now, before);

  const sites = sortRows(
    read.map((entry) => ({
      name: entry.site.host,
      visits: entry.series.visits ?? 0,
      pageViews: entry.series.pageViews ?? 0,
      summary: {
        site: entry.site,
        series: entry.series,
        mostNewVisits: entry.site.host === marked,
      },
    })),
  ).map((row) => row.summary);

  return { today: window.today, range: window.range, total, sites };
}

/** A site's screen: its series, its pages with titles, and each breakdown list. */
export function siteView(
  context: QueryContext,
  siteId: number,
  choice: RangeChoice,
): SiteView | null {
  const site = findSite(context, siteId);
  if (site === null) return null;
  const window = windowOf(context, choice);
  const first = addedDay(site.addedAt, context.timeZone);
  const days = readDays(context, siteId, window, first);
  const siteSeries = series(window.range, days, window.before, days, first);

  const counted = isCounted(window.range.to, first);
  const span = { siteId, from: laterOf(window.range.from, first), to: window.range.to };
  // A row with no visits is left out (a campaign first seen on a later hit of a visit): every
  // listed row is someone's way in, and "Show more" and Other count only those.
  const breakdown = (dimension: Dimension): Row[] =>
    counted
      ? sortRows(
          namedRows(dimension, context.store.dayBreakdown(span, dimension)).filter(
            (row) => row.visits > 0,
          ),
        )
      : [];

  // At most MAX_PAGE_ROWS pages are listed (the rest fold into Other), and only those are read
  // day by day (month by month on 12 months) for their plots and changes.
  const capped = capRows(breakdown("page"), MAX_PAGE_ROWS);
  const titles = context.store.titles(siteId);
  const byPage = new Map<string, DayFigures[]>();
  if (counted) {
    const from = laterOf(window.before.from, first);
    const names = capped.rows
      .map((row) => row.name)
      .filter((name) => !(capped.folded && name === OTHER));
    const by = window.range.length === "12m" ? "month" : "day";
    for (const { name, ...day } of context.store.dayNameSeries(
      { siteId, from, to: window.range.to },
      "page",
      names,
      by,
    )) {
      const days = byPage.get(name);
      if (days === undefined) byPage.set(name, [day]);
      else days.push(day);
    }
  }
  const rows = capped.rows.map((row) => {
    const folded = capped.folded && row.name === OTHER;
    const days = byPage.get(row.name) ?? [];
    return {
      row,
      series: folded ? null : series(window.range, days, window.before, days, first),
    };
  });
  // R57 among the listed pages: their visits against the range before, when it was counted.
  let marked: string | null = null;
  if (counted && isCounted(window.before.to, first)) {
    const now = new Map<string, number>();
    const before = new Map<string, number>();
    for (const { row, series: s } of rows) {
      if (s === null) continue;
      now.set(row.name, row.visits);
      before.set(row.name, s.previousVisits ?? 0);
    }
    marked = mostNewVisits(now, before);
  }
  const pages = rows.map(({ row, series: s }) => ({
    name: row.name,
    visits: row.visits,
    pageViews: row.pageViews,
    title: titles.get(row.name) ?? null,
    mostNewVisits: row.name === marked,
    series: s,
  }));

  const lists = Object.fromEntries(
    LIST_DIMENSIONS.map((dimension) => [
      dimension,
      capRows(breakdown(dimension), MAX_LIST_ROWS).rows,
    ]),
  ) as { [D in ListDimension]: Row[] };

  return { today: window.today, range: window.range, site, series: siteSeries, pages, lists };
}

/** Whether the page has a counted day from the site's first day to today. */
function wasCounted(
  context: QueryContext,
  siteId: number,
  first: string,
  today: string,
  page: string,
): boolean {
  if (first > today) return false;
  const only = { dimension: "page", name: page } as const;
  return context.store.days({ siteId, from: first, to: today }, only).length > 0;
}

/** One page of a site: its visits and page views over the range (R45); null when unknown. */
export function pageView(
  context: QueryContext,
  siteId: number,
  page: string,
  choice: RangeChoice,
): PageView | null {
  const site = findSite(context, siteId);
  if (site === null) return null;
  const window = windowOf(context, choice);
  const first = addedDay(site.addedAt, context.timeZone);
  const title = context.store.titles(siteId).get(page) ?? null;
  const days = readDays(context, siteId, window, first, page);
  // A page with no title that the site never counted is unknown: its screen is a 404.
  if (
    title === null &&
    days.length === 0 &&
    !wasCounted(context, siteId, first, window.today, page)
  )
    return null;
  return {
    today: window.today,
    range: window.range,
    site,
    page,
    title,
    series: series(window.range, days, window.before, days, first),
  };
}
