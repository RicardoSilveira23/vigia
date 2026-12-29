// The figures of each screen, read from the store. Reads only (reporting never writes).

import {
  type DayFigures,
  type DayRange,
  type Dimension,
  type Figures,
  HOUR_MS,
  type HourRange,
  hourIndex,
  type Mark,
  type NameDayFigures,
  type NameFigures,
  type Only,
  PAIR_KINDS,
  type PairKind,
  type Site,
  type Store,
} from "../../store";
import {
  addDays,
  addedDay,
  type Comparison,
  comparison,
  drawnRange,
  laterOf,
  type Range,
  type RangeLength,
  rangeAt,
  rangeBefore,
  todayIn,
} from "../dates";
import { type DayReads, dayReads } from "./first-hour";
import { capRows, type ListRow, listRows, mostNewVisits, OTHER, sortRows } from "./lists";
import { readUsual, readWeek, sumUsual, type Usual } from "./read-usual";

/** The most rows a site's pages list holds (R64); past it, pages fold into Other. */
export const MAX_PAGE_ROWS = 100;
/** The most rows each breakdown list holds; past it, names fold into Other. */
export const MAX_LIST_ROWS = 100;
/** The pages Home lists as most read (R487). */
const MOST_READ_ROWS = 3;

import {
  type Compared,
  compareWith,
  isCounted,
  type Series,
  series,
  sumCompared,
  sumDays,
  sumFigures,
} from "./series";
import type { UsualWeek } from "./usual";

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
  readonly usual: Usual;
  /** The site with the largest rise in visits over the range before (R57). */
  readonly mostNewVisits: boolean;
}

/** One of the most read pages of all sites (R487). */
export interface MostRead {
  readonly site: Site;
  readonly page: string;
  readonly series: Series;
}

export interface HomeView {
  readonly today: string;
  /** The part of the range that is drawn (R480). */
  readonly range: Range;
  /** All sites added together, day by day. */
  readonly total: Series;
  /** The sites' usuals added together (R533). */
  readonly usual: Usual;
  /** Sorted by visits, then host. */
  readonly sites: readonly SiteSummary[];
  /** The most visited pages of all sites, by visits, then host, then path; none without visits. */
  readonly mostRead: readonly MostRead[];
}

export interface PageRow extends ListRow {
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
  /** The part of the range that is drawn (R480). */
  readonly range: Range;
  readonly site: Site;
  /** Every site of the instance: as referrers they lead nowhere (R415). */
  readonly hosts: readonly string[];
  readonly series: Series;
  readonly usual: Usual;
  /** The last 56 finished days, whatever the range (R540a); null for a site too new to have one. */
  readonly week: UsualWeek | null;
  /** The site's marked days, newest first (R424). */
  readonly marks: readonly Mark[];
  /** Sorted by visits, then path, Other last (R44), at most MAX_PAGE_ROWS; empty when no day is counted. */
  readonly pages: readonly PageRow[];
  /**
   * Each breakdown, sorted like pages, at most MAX_LIST_ROWS rows. No referrer is the row Direct; no campaign is left out,
   * so campaign rows add up to the visits that came with a campaign, not to the total.
   */
  readonly lists: { readonly [D in ListDimension]: readonly ListRow[] };
}

export interface PageView {
  readonly today: string;
  /** The part of the range that is drawn (R480). */
  readonly range: Range;
  readonly site: Site;
  /** Every site of the instance: as referrers they lead nowhere (R415). */
  readonly hosts: readonly string[];
  readonly page: string;
  readonly title: string | null;
  /** The page's visits and page views over the range (R45). */
  readonly series: Series;
  readonly usual: Usual;
  /** The marked days of its site, newest first (R423). */
  readonly marks: readonly Mark[];
  /** What its visits came with, sorted and capped like a site's lists (R413). */
  readonly lists: { readonly [K in PairKind]: readonly ListRow[] };
  /**
   * The first day the lists count, when they cover fewer of the days drawn than the visits do; null
   * otherwise, as for a site added after sources were first counted (R416).
   */
  readonly listsSince: string | null;
}

export interface Window {
  readonly today: string;
  readonly range: Range;
  /** The whole range before (R42), of which `comparison` compares a part while the range runs. */
  readonly before: Range;
  readonly comparison: Comparison;
}

/** The range drawn, counting since `since` (R480), and what the change of the whole range compares. */
export function windowOf(context: QueryContext, choice: RangeChoice, since: string | null): Window {
  const today = todayIn(context.now, context.timeZone);
  const whole = rangeAt(choice.length, today, choice.back ?? 0);
  return {
    today,
    range: drawnRange(whole, since),
    before: rangeBefore(whole, today),
    comparison: comparison(whole, context.now, context.timeZone),
  };
}

/**
 * Whether a change can be shown: every day of the range before comes after the day the site was
 * added, which was counted only in part (R404).
 */
function hasChange(window: Window, first: string): boolean {
  return window.comparison.from > first;
}

/** Figures less a part of them. */
function less(whole: Figures, part: Figures): Figures {
  return { visits: whole.visits - part.visits, pageViews: whole.pageViews - part.pageViews };
}

/** A site's day reads, its first hits on the day it was added. */
export function readsOf(context: QueryContext, site: Site): DayReads {
  return dayReads(context.store, site, context.timeZone);
}

/** One site's series, or one page's or source's: its days over the range and what its change compares. */
export function readSeries(
  context: QueryContext,
  site: Site,
  window: Window,
  first: string,
  only?: Only,
): { days: DayFigures[]; compared: Compared | null; series: Series } {
  const siteId = site.id;
  const reads = readsOf(context, site);
  const { range, comparison: spans } = window;
  const from = laterOf(range.from, first);
  const days = from > range.to ? [] : reads.days({ siteId, from, to: range.to }, only);
  let compared: Compared | null = null;
  if (hasChange(window, first)) {
    const hours = (span: Comparison["hours"]) =>
      span === null ? [] : context.store.hours({ siteId, ...span }, only);
    const before = reads.days({ siteId, from: spans.from, to: spans.to }, only);
    const day = addDays(spans.to, 1);
    compared = compareWith(
      less(sumFigures(days), sumFigures(hours(spans.leftOut))),
      window.before,
      [...before, ...hours(spans.hours).map((hour) => ({ ...hour, day }))],
    );
  }
  return { days, compared, series: series(range, days, first, compared) };
}

export function findSite(context: QueryContext, siteId: number): Site | null {
  return context.store.sites().find((site) => site.id === siteId) ?? null;
}

/** Every site of the instance, as listed. */
export const hostsOf = (context: QueryContext) => context.store.sites().map((site) => site.host);

/**
 * The visits of each of the 7 days before the day of the last hit of `sites`, added up over them,
 * oldest first (R486); empty when none was ever hit. That day itself may have barely begun.
 */
export function lastWeek(context: QueryContext, sites: readonly Site[]): number[] {
  const last = Math.max(...sites.map((site) => site.lastHitAt ?? Number.NEGATIVE_INFINITY));
  if (!Number.isFinite(last)) return [];
  // The store counts a hit on the day its hour starts in: a zone off by half an hour can differ.
  const to = addDays(todayIn(hourIndex(last) * HOUR_MS, context.timeZone), -1);
  const from = addDays(to, -6);
  const days = sumDays(
    sites.map((site) => readsOf(context, site).days({ siteId: site.id, from, to })),
  );
  const visits = new Map(days.map((day) => [day.day, day.visits]));
  return Array.from({ length: 7 }, (_, i) => visits.get(addDays(from, i)) ?? 0);
}

/** A site as Home reads it: the day it was added and the days counted in the range. */
interface Counted {
  readonly site: Site;
  readonly first: string;
  readonly days: readonly DayFigures[];
}

/** The most visited pages of all sites over the range (R487). Other names no page. */
function mostRead(context: QueryContext, window: Window, counted: readonly Counted[]): MostRead[] {
  const { to } = window.range;
  // By host, and the sort is stable: pages with the same visits stay by site, then path.
  const leading = [...counted]
    .sort((a, b) => (a.site.host < b.site.host ? -1 : 1))
    .flatMap(({ site, first, days }) => {
      if (days.length === 0) return [];
      const span = { siteId: site.id, from: laterOf(window.range.from, first), to };
      const pages = readsOf(context, site)
        .dayBreakdown(span, "page")
        .filter((row) => row.name !== OTHER && row.visits > 0);
      return sortRows(pages)
        .slice(0, MOST_READ_ROWS)
        .map(({ name, visits }) => ({ site, first, page: name, visits }));
    })
    .sort((a, b) => b.visits - a.visits)
    .slice(0, MOST_READ_ROWS);
  return leading.map(({ site, first, page }) => ({
    site,
    page,
    series: readSeries(context, site, window, first, { dimension: "page", name: page }).series,
  }));
}

/** Home: every site's series, the all-sites total and the most read pages over one range. */
export function homeView(context: QueryContext, choice: RangeChoice): HomeView {
  const added = context.store
    .sites()
    .map((site) => ({ site, first: addedDay(site.addedAt, context.timeZone) }));
  const earliest = added.map((entry) => entry.first).sort()[0] ?? null;
  // Every row's small plot draws the days of the total's chart.
  const window = windowOf(context, choice, earliest);
  const read = added.map((entry) => {
    const figures = readSeries(context, entry.site, window, entry.first);
    const usual = readUsual(context, entry.site, window, entry.first, figures.days);
    return { ...entry, ...figures, usual };
  });

  const all = sumDays(read.map((entry) => entry.days));
  const compared = sumCompared(read.map((entry) => entry.compared));
  const total = series(window.range, all, earliest, compared);

  const now = new Map<string, number>();
  const before = new Map<string, number>();
  for (const entry of read) {
    if (entry.compared === null) continue;
    now.set(entry.site.host, entry.compared.now.visits);
    before.set(entry.site.host, entry.compared.before.visits);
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
        usual: entry.usual,
        mostNewVisits: entry.site.host === marked,
      },
    })),
  ).map((row) => row.summary);

  return {
    today: window.today,
    range: window.range,
    total,
    usual: sumUsual(read.map((entry) => entry.usual)),
    sites,
    mostRead: mostRead(context, window, read),
  };
}

/**
 * Where the figures of a list of pages come from, day by day (month by month on 12 months) and by the
 * hour: the site's counters, or its pairs with one source. Either may give more pages than named.
 */
export interface PageReads {
  days(range: DayRange, pages: readonly string[], by: "day" | "month"): NameDayFigures[];
  hours(range: HourRange): NameFigures[];
}

/** The figures of a range by the bars it is drawn in. */
export const stepOf = (range: Range) => (range.length === "12m" ? "month" : "day");

/** What the changes of the pages in `names` compare; asked for only when one can be shown (R404). */
function comparePages(
  reads: PageReads,
  siteId: number,
  window: Window,
  names: readonly string[],
): (page: ListRow) => Compared {
  const { before, comparison: spans } = window;
  const listed = new Set(names);
  const byPage = <T extends NameFigures>(rows: readonly T[]) =>
    Map.groupBy(
      rows.filter((row) => listed.has(row.name)),
      (row) => row.name,
    );
  const hours = (span: Comparison["hours"]) =>
    span === null ? [] : reads.hours({ siteId, ...span });
  const day = addDays(spans.to, 1);
  const earlier = byPage([
    ...reads.days({ siteId, from: spans.from, to: spans.to }, names, stepOf(before)),
    ...hours(spans.hours).map((row) => ({ ...row, day })),
  ]);
  const leftOut = byPage(hours(spans.leftOut));
  return (page) =>
    compareWith(
      less(page, sumFigures(leftOut.get(page.name) ?? [])),
      before,
      earlier.get(page.name) ?? [],
    );
}

/**
 * The rows of a list of pages over the range, from the figures of every page by day (by month on 12
 * months): at most MAX_PAGE_ROWS, the rest folded into Other, and only those are compared with the
 * range before. `first` is the first day they were counted.
 */
export function pageRows(
  context: QueryContext,
  siteId: number,
  window: Window,
  first: string,
  figures: readonly NameDayFigures[],
  reads: PageReads,
): Omit<PageRow, "mostNewVisits">[] {
  const capped = capRows(listRows("page", figures, window.range, first), MAX_PAGE_ROWS);
  const titles = context.store.titles(siteId);
  const isFolded = (row: ListRow) => capped.folded && row.name === OTHER;
  const names = capped.rows.filter((row) => !isFolded(row)).map((row) => row.name);
  const listed = new Set(names);
  const own = Map.groupBy(
    figures.filter((row) => listed.has(row.name)),
    (row) => row.name,
  );
  const compared =
    names.length > 0 && hasChange(window, first)
      ? comparePages(reads, siteId, window, names)
      : () => null;
  return capped.rows.map((row) => ({
    ...row,
    title: titles.get(row.name) ?? null,
    series: isFolded(row)
      ? null
      : series(window.range, own.get(row.name) ?? [], first, compared(row)),
  }));
}

/** A site's screen: its series, its pages with titles, and each breakdown list. */
export function siteView(
  context: QueryContext,
  siteId: number,
  choice: RangeChoice,
): SiteView | null {
  const site = findSite(context, siteId);
  if (site === null) return null;
  const first = addedDay(site.addedAt, context.timeZone);
  const window = windowOf(context, choice, first);
  const { range } = window;
  const { days, series: siteSeries } = readSeries(context, site, window, first);
  const reads = readsOf(context, site);

  const counted = isCounted(range.to, first);
  const span = { siteId, from: laterOf(range.from, first), to: range.to };
  const figures = (dimension: Dimension) =>
    counted ? reads.valueSeries(span, dimension, stepOf(range)) : [];

  const { store } = context;
  const rows = pageRows(context, siteId, window, first, figures("page"), {
    days: (over, names, by) => store.dayNameSeries(over, "page", names, by),
    hours: (over) => store.hourBreakdown(over, "page"),
  });
  // R57 among the listed pages, from the spans their changes compare (R406).
  const now = new Map<string, number>();
  const before = new Map<string, number>();
  for (const { name, series: s } of rows) {
    if (s === null || s.comparedVisits === null || s.previousVisits === null) continue;
    now.set(name, s.comparedVisits);
    before.set(name, s.previousVisits);
  }
  const marked = mostNewVisits(now, before);
  const pages = rows.map((row) => ({ ...row, mostNewVisits: row.name === marked }));

  const lists = Object.fromEntries(
    LIST_DIMENSIONS.map((dimension) => [
      dimension,
      capRows(listRows(dimension, figures(dimension), range, first), MAX_LIST_ROWS).rows,
    ]),
  ) as { [D in ListDimension]: ListRow[] };

  return {
    today: window.today,
    range,
    site,
    hosts: hostsOf(context),
    series: siteSeries,
    usual: readUsual(context, site, window, first, days),
    week: readWeek(context, site, first),
    marks: store.marks(siteId),
    pages,
    lists,
  };
}

/** Whether a page or a source has a counted day from the site's first day to today. */
export function wasCounted(
  context: QueryContext,
  site: Site,
  first: string,
  today: string,
  only: Only,
): boolean {
  if (first > today) return false;
  const range = { siteId: site.id, from: first, to: today };
  return readsOf(context, site).days(range, only).length > 0;
}

/** Whether a page's screen exists: the page has a title or was counted. */
export function hasPage(context: QueryContext, siteId: number, page: string): boolean {
  const site = findSite(context, siteId);
  if (site === null) return false;
  if (context.store.titles(siteId).has(page)) return true;
  const first = addedDay(site.addedAt, context.timeZone);
  const today = todayIn(context.now, context.timeZone);
  return wasCounted(context, site, first, today, { dimension: "page", name: page });
}

/** The days of a window that the pairs of a site cover, and what a list of them says (R416). */
export interface PairSpan {
  /** The first full day of pairs. */
  readonly since: string;
  /** Null when the range ended before that day. */
  readonly span: DayRange | null;
  /** The day to say, when the list covers fewer of the days drawn than the visits do; else null. */
  readonly said: string | null;
}

/**
 * Read from the day the lists name: sources of the hours counted on the day before it are left out,
 * so that the rows add up to the visits since that day.
 */
export function pairSpan(context: QueryContext, site: Site, window: Window): PairSpan {
  const since = context.store.pairsSince(site);
  const { from, to } = window.range;
  return {
    since,
    span: since > to ? null : { siteId: site.id, from: laterOf(from, since), to },
    said: from < since && addedDay(site.addedAt, context.timeZone) < since ? since : null,
  };
}

/** One page of a site: its visits, page views and sources over the range (R45, R413); null when unknown. */
export function pageView(
  context: QueryContext,
  siteId: number,
  page: string,
  choice: RangeChoice,
): PageView | null {
  const site = findSite(context, siteId);
  if (site === null) return null;
  const first = addedDay(site.addedAt, context.timeZone);
  const window = windowOf(context, choice, first);
  const title = context.store.titles(siteId).get(page) ?? null;
  const only = { dimension: "page", name: page } as const;
  const { days, series: pageSeries } = readSeries(context, site, window, first, only);
  // A page with no title that the site never counted is unknown: its screen is a 404.
  if (title === null && days.length === 0 && !wasCounted(context, site, first, window.today, only))
    return null;
  const { range } = window;
  const { since, span, said } = pairSpan(context, site, window);
  const reads = readsOf(context, site);
  const lists = Object.fromEntries(
    PAIR_KINDS.map((kind) => [
      kind,
      span === null
        ? []
        : capRows(
            listRows(kind, reads.pairSeries(span, kind, { page }, stepOf(range)), range, since),
            MAX_LIST_ROWS,
          ).rows,
    ]),
  ) as { [K in PairKind]: ListRow[] };
  return {
    today: window.today,
    range,
    site,
    hosts: hostsOf(context),
    page,
    title,
    series: pageSeries,
    usual: readUsual(context, site, window, first, days, only),
    marks: context.store.marks(siteId),
    lists,
    listsSince: said,
  };
}
