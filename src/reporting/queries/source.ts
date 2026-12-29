// The figures of a source's screen (R414, R541a): the visits one referrer, campaign or country brought
// to a site or to all of them, from the sites' own counters, and the pages it is paired with, from the
// pairs. The two count different things, so the pages need not add up to the total. Reads only.
import type { Mark, PairKind, Site } from "../../store";
import { addedDay, type Range } from "../dates";
import { type ChangedRow, changedRows, DIRECT, isSource, NO_NAME, OTHER, sortRows } from "./lists";
import { cutPages, ofSite } from "./pages";
import { readUsual, type Usual } from "./read-usual";
import { type Series, series as seriesOf } from "./series";
import {
  findSite,
  hostsOf,
  type NameReads,
  type PageRow,
  pageRows,
  pairSpan,
  type QueryContext,
  type RangeChoice,
  readNames,
  readSeries,
  readsOf,
  type SitePage,
  scopeOf,
  seriesRow,
  siteReads,
  stepOf,
  sumSeries,
  titler,
  wasCounted,
  windowOf,
} from "./views";

export interface SourceView {
  readonly today: string;
  readonly range: Range;
  readonly site: Site;
  readonly kind: PairKind;
  /** The source as listed: Direct for visits with no referrer, a country by its code. */
  readonly name: string;
  /** All visits of the site, which the source's are a part of. */
  readonly total: Series;
  /** The site's visits that began with the source. */
  readonly series: Series;
  readonly usual: Usual;
  /** The marked days of the site, newest first (R423). */
  readonly marks: readonly Mark[];
  /** The pages opened from it, sorted and capped like a site's pages; none is marked as most new. */
  readonly pages: readonly PageRow[];
}

/** A site that a source led to: a row named by its host. */
export interface SourceSite extends ChangedRow {
  readonly site: Site;
}

/** One source over all sites. */
export interface AllSourceView {
  readonly today: string;
  /** The part of the range that is drawn (R480). */
  readonly range: Range;
  readonly kind: PairKind;
  /** The source as listed, as in SourceView. */
  readonly name: string;
  /** All visits of all sites, which the source's are a part of (R515). */
  readonly total: Series;
  /** The visits that began with the source. */
  readonly series: Series;
  /** The sites it brought visits to, by visits, then host. */
  readonly sites: readonly SourceSite[];
  /** The pages opened from it, by visits, then host, then path; at most MAX_PAGE_ROWS, Other last. */
  readonly pages: readonly SitePage[];
}

/** The name a source is stored under. */
const storedName = (kind: PairKind, name: string) =>
  kind === "referrer" && name === DIRECT ? NO_NAME : name;

/**
 * Whether a site ever counted a source (R417). A name can be known beside a page only: a site no
 * longer listed was one of the instance (R411).
 */
function everCounted(
  context: QueryContext,
  site: Site,
  today: string,
  kind: PairKind,
  stored: string,
): boolean {
  const first = addedDay(site.addedAt, context.timeZone);
  if (wasCounted(context, site, first, today, { dimension: kind, name: stored })) return true;
  const from = context.store.pairsSince(site);
  if (from > today) return false;
  const range = { siteId: site.id, from, to: today };
  return readsOf(context, site).dayPairs(range, kind, { name: stored }).length > 0;
}

/**
 * One source of a site over the range; null when the name leads nowhere (R415) or the site never
 * counted it (R417).
 */
export function sourceView(
  context: QueryContext,
  siteId: number,
  kind: PairKind,
  name: string,
  choice: RangeChoice,
): SourceView | null {
  const { store } = context;
  const site = findSite(context, siteId);
  if (site === null) return null;
  if (!isSource(kind, name, hostsOf(context))) return null;
  const stored = storedName(kind, name);
  const first = addedDay(site.addedAt, context.timeZone);
  const window = windowOf(context, choice);
  const { today, range } = window;
  const own = siteReads(context, site, { dimension: kind, name: stored });
  const { days, series } = readSeries(context, site, window, first, own);
  const { since, span } = pairSpan(context, site, window);
  const reads = readsOf(context, site);
  const side = { name: stored };
  const paired = span === null ? [] : reads.pairSeries(span, kind, side, stepOf(range));
  const known =
    days.length > 0 || paired.length > 0 || everCounted(context, site, today, kind, stored);
  if (!known) return null;
  const pages = pageRows(context, siteId, window, since, paired, {
    days: (over, _names, by) => store.pairSeries(over, kind, side, by),
    hours: (over) => store.hourPairs(over, kind, side),
  }).map((row) => ({ ...row, mostNewVisits: false }));
  const usual = readUsual(context, site, window, first, days, own);
  const marks = store.marks(siteId);
  const { series: total } = readSeries(context, site, window, first);
  return { today, range, site, kind, name, total, series, usual, marks, pages };
}

/** The pages paired with a source on a site. */
function pairedReads(context: QueryContext, site: Site, kind: PairKind, stored: string): NameReads {
  const reads = readsOf(context, site);
  const side = { name: stored };
  return {
    series: (range, by) => reads.pairSeries(range, kind, side, by),
    days: (range) => reads.dayPairs(range, kind, side),
    hours: (range) => context.store.hourPairs(range, kind, side),
  };
}

/**
 * One source over all sites: those it led to and the pages opened from it; null when the name leads
 * nowhere (R415) or no site ever counted it (R417). A site's pages are read from the first day its
 * pairs are complete.
 */
export function allSourceView(
  context: QueryContext,
  kind: PairKind,
  name: string,
  choice: RangeChoice,
): AllSourceView | null {
  const scope = scopeOf(context, null, choice);
  if (!isSource(kind, name, scope.hosts)) return null;
  const stored = storedName(kind, name);
  const { window } = scope;
  const { today, range } = window;
  const read = scope.sites.map(({ site, first }) => {
    const own = siteReads(context, site, { dimension: kind, name: stored });
    const paired = pairedReads(context, site, kind, stored);
    return {
      site,
      visits: readSeries(context, site, window, first, own),
      pages: readNames(site.id, window, context.store.pairsSince(site), paired),
    };
  });
  const known =
    read.some(({ visits, pages }) => visits.days.length > 0 || pages.figures.length > 0) ||
    read.some(({ site }) => everCounted(context, site, today, kind, stored));
  if (!known) return null;
  // Other is of all the sites: a day is not counted in it only when none of them was.
  const since = read.map(({ pages }) => pages.first).sort()[0] ?? null;
  const other = { ...seriesRow(OTHER, seriesOf(range, [], since, null)), site: null };
  const every = read.flatMap(({ site, pages }) =>
    ofSite(site, changedRows("page", [pages], range)),
  );
  return {
    today,
    range,
    kind,
    name,
    total: sumSeries(
      scope,
      scope.sites.map(({ site, first }) => readSeries(context, site, window, first)),
    ),
    series: sumSeries(
      scope,
      read.map(({ visits }) => visits),
    ),
    sites: sortRows(
      read.map(({ site, visits }) => ({ ...seriesRow(site.host, visits.series), site })),
    ).filter((row) => row.visits > 0),
    pages: titler(context)(cutPages([...every, other])),
  };
}
