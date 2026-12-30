// The figures of Pages (R541b): the most visited pages, and those whose visits rose and fell most, over
// all sites or of one. Pages are not parts of a site's visits: one visit can count for several. Reads only.
import type { Mark, Site } from "../../store";
import type { Range } from "../dates";
import { type ChangedRow, changedRows, cutRows, mostMoved, OTHER, sortRows } from "./lists";
import type { Series } from "./series";
import {
  dimensionReads,
  MAX_PAGE_ROWS,
  type QueryContext,
  type RangeChoice,
  readNames,
  readSeries,
  type SitePage,
  scopeOf,
  siteReads,
  sumSeries,
  titler,
} from "./views";

/** The pages listed over all sites. */
const ALL_SITES_ROWS = 24;

/** The most visited page with the days of its graph. */
export interface TopPage {
  readonly site: Site;
  readonly page: string;
  readonly title: string | null;
  readonly series: Series;
}

export interface PagesView {
  readonly today: string;
  /** The part of the range that is drawn (R480). */
  readonly range: Range;
  /** Null over all sites. */
  readonly site: Site | null;
  /** All visits of the scope, which a page's visits are a part of (R515). */
  readonly total: Series;
  /** The most visited page; null when none was visited. Other is no page. */
  readonly top: TopPage | null;
  /** The marked days of the site, newest first (R423); none over all sites. */
  readonly marks: readonly Mark[];
  /**
   * By visits, then host, then path: over all sites the first ALL_SITES_ROWS, without Other; of one
   * site at most MAX_PAGE_ROWS, Other last.
   */
  readonly pages: readonly SitePage[];
  /** The pages that moved most, out of every page counted in either span; of sites with a change (R404). */
  readonly rose: readonly SitePage[];
  readonly fell: readonly SitePage[];
}

/** A row of a page before its title is read. */
export type Untitled = Omit<SitePage, "title">;

/** Orders pages of several sites by host, then path: a space comes before all a host is made of. */
const pageKey = ({ site, name }: Untitled) => `${site?.host} ${name}`;

/** Rows of one site's pages; Other is no page of it. */
export const ofSite = (site: Site, rows: readonly ChangedRow[]): Untitled[] =>
  rows.map((row) => ({ ...row, site: row.name === OTHER ? null : site }));

/** Rows of pages cut to MAX_PAGE_ROWS, all that is Other in one row. */
export const cutPages = (rows: readonly Untitled[]): Untitled[] =>
  cutRows(rows, MAX_PAGE_ROWS, (other) => ({ ...other, site: null }), pageKey);

/** Pages over all sites with `siteId` null, or of one; null when no such site is listed. */
export function pagesView(
  context: QueryContext,
  siteId: number | null,
  choice: RangeChoice,
): PagesView | null {
  const scope = scopeOf(context, siteId, choice);
  if (scope === null) return null;
  const { site, sites, window } = scope;
  const { range } = window;
  const every = sites.flatMap((entry) => {
    const reads = dimensionReads(context, entry.site, "page");
    const names = readNames(entry.site.id, window, entry.first, reads);
    return ofSite(entry.site, changedRows("page", [names], range));
  });
  const visited = every.filter((row) => row.site !== null && row.visits > 0);
  const listed =
    site === null ? sortRows(visited, pageKey).slice(0, ALL_SITES_ROWS) : cutPages(every);
  const titled = titler(context);
  const pages = titled(listed);
  const { rose, fell } = mostMoved(every, pageKey);

  const [first] = pages;
  const at = sites.find((entry) => entry.site === first?.site);
  let top: TopPage | null = null;
  if (first !== undefined && at !== undefined) {
    const reads = siteReads(context, at.site, { dimension: "page", name: first.name });
    const { series } = readSeries(context, at.site, window, at.first, reads);
    top = { site: at.site, page: first.name, title: first.title, series };
  }
  return {
    today: window.today,
    range,
    site,
    total: sumSeries(
      scope,
      sites.map((entry) => readSeries(context, entry.site, window, entry.first)),
    ),
    top,
    marks: site === null ? [] : context.store.marks(site.id),
    pages,
    rose: titled(rose),
    fell: titled(fell),
  };
}
