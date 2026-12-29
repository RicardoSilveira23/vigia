// The figures of Sources (R541, R541a): the visits that had a referrer, and where all visits came from,
// over all sites or of one. Reads only.
import type { Figures, Mark, Only, Site } from "../../store";
import type { Range } from "../dates";
import { type ChangedRow, changedRows, cutRows, NO_NAME } from "./lists";
import { readUsual, sumUsual, type Usual } from "./read-usual";
import type { Series } from "./series";
import {
  dimensionReads,
  LIST_DIMENSIONS,
  type ListDimension,
  MAX_LIST_ROWS,
  type QueryContext,
  type RangeChoice,
  readNames,
  readSeries,
  type SeriesReads,
  scopeOf,
  siteReads,
  sumSeries,
} from "./views";

/** The parts of a band: with more kinds the first 4 stay and the rest is Other (R541). */
const MAX_BAND_PARTS = 5;

/** The most rows of each list; what is left folds into Other. */
const MOST_ROWS: Readonly<Record<ListDimension, number>> = {
  referrer: MAX_LIST_ROWS,
  campaign: MAX_LIST_ROWS,
  country: MAX_LIST_ROWS,
  size: MAX_BAND_PARTS,
  browser: MAX_BAND_PARTS,
  system: MAX_BAND_PARTS,
};

export interface SourcesView {
  readonly today: string;
  /** The part of the range that is drawn (R480). */
  readonly range: Range;
  /** Null over all sites. */
  readonly site: Site | null;
  /** Every site of the instance: as referrers they lead nowhere (R415). */
  readonly hosts: readonly string[];
  /** All visits of the scope, which campaigns are parts of (R515). */
  readonly total: Series;
  /** The visits that had a referrer. */
  readonly referred: Series;
  /** What is usual for them (R533). */
  readonly usual: Usual;
  /** The marked days of the site, newest first (R423); none over all sites. */
  readonly marks: readonly Mark[];
  /**
   * Each list with the days and the change of its rows, sorted by visits with Other last; the bands
   * of sizes, browsers and systems at MAX_BAND_PARTS. Named as in SiteView.
   */
  readonly lists: { readonly [D in ListDimension]: readonly ChangedRow[] };
}

/** The visits with no referrer. Every visit counts under one or under none. */
const NO_REFERRER: Only = { dimension: "referrer", name: NO_NAME };

/** Rows of a whole less those of a part of it, matched by day or by hour. */
function less<T extends Figures>(
  whole: readonly T[],
  part: readonly T[],
  timeOf: (row: T) => string | number,
): T[] {
  const parts = new Map(part.map((row) => [timeOf(row), row]));
  return whole.map((row) => {
    const { visits = 0, pageViews = 0 } = parts.get(timeOf(row)) ?? {};
    return { ...row, visits: row.visits - visits, pageViews: row.pageViews - pageViews };
  });
}

/** Sources over all sites with `siteId` null, or of one; null when no such site is listed. */
export function sourcesView(
  context: QueryContext,
  siteId: number | null,
  choice: RangeChoice,
): SourcesView | null {
  const scope = scopeOf(context, siteId, choice);
  if (scope === null) return null;
  const { site, hosts, sites, window } = scope;
  const read = sites.map(({ site: one, first }) => {
    const all = siteReads(context, one);
    const none = siteReads(context, one, NO_REFERRER);
    const some: SeriesReads = {
      days: (range) => less(all.days(range), none.days(range), (row) => row.day),
      hours: (range) => less(all.hours(range), none.hours(range), (row) => row.hour),
    };
    const referred = readSeries(context, one, window, first, some);
    return {
      total: readSeries(context, one, window, first, all),
      referred,
      usual: readUsual(context, one, window, first, referred.days, some),
    };
  });
  const listOf = (dimension: ListDimension) => {
    const names = sites.map((entry) =>
      readNames(entry.site.id, window, entry.first, dimensionReads(context, entry.site, dimension)),
    );
    return cutRows(changedRows(dimension, names, window.range), MOST_ROWS[dimension], (row) => row);
  };
  return {
    today: window.today,
    range: window.range,
    site,
    hosts,
    total: sumSeries(
      scope,
      read.map((entry) => entry.total),
    ),
    referred: sumSeries(
      scope,
      read.map((entry) => entry.referred),
    ),
    usual: sumUsual(read.map((entry) => entry.usual)),
    marks: site === null ? [] : context.store.marks(site.id),
    lists: Object.fromEntries(
      LIST_DIMENSIONS.map((dimension) => [dimension, listOf(dimension)]),
    ) as { [D in ListDimension]: ChangedRow[] },
  };
}
