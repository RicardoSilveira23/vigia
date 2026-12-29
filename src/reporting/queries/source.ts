// The figures of a source's screen (R414): the visits one referrer, campaign or country of a site
// brought, from the site's own counters, and the pages it is paired with, from the pairs. The two
// count different things, so the pages need not add up to the total. Reads only.
import type { Mark, PairKind, Site } from "../../store";
import { addedDay, type Range } from "../dates";
import { DIRECT, isSource, NO_NAME } from "./lists";
import { type Series, series, sumCompared, sumDays } from "./series";
import {
  findSite,
  hostsOf,
  listRows,
  type PageRow,
  pageRows,
  pairSpan,
  type QueryContext,
  type RangeChoice,
  readSeries,
  readsOf,
  wasCounted,
  windowOf,
} from "./views";

export interface SourceView {
  readonly today: string;
  /** The part of the range that is drawn (R480). */
  readonly range: Range;
  readonly site: Site;
  readonly kind: PairKind;
  /** The source as listed: Direct for visits with no referrer, a country by its code. */
  readonly name: string;
  /** The site's visits that began with the source. */
  readonly series: Series;
  /** The marked days of the site, newest first (R423). */
  readonly marks: readonly Mark[];
  /** The pages opened from it, sorted and capped like a site's pages; none is marked as most new. */
  readonly pages: readonly PageRow[];
  /** The first day the pages count, when they cover fewer of the days drawn; else null (R416). */
  readonly pagesSince: string | null;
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
  const stored = kind === "referrer" && name === DIRECT ? NO_NAME : name;
  const first = addedDay(site.addedAt, context.timeZone);
  const window = windowOf(context, choice, first);
  const { today, range } = window;
  const only = { dimension: kind, name: stored } as const;
  const { days, series } = readSeries(context, site, window, first, only);
  const { since, span, said } = pairSpan(context, site, window);
  const reads = readsOf(context, site);
  const paired = span === null ? [] : reads.dayPairs(span, kind, { name: stored });
  // A name can be known beside a page only: a site no longer listed was one of the instance (R411).
  const known =
    days.length > 0 ||
    paired.length > 0 ||
    wasCounted(context, site, first, today, only) ||
    (since <= today &&
      reads.dayPairs({ siteId, from: since, to: today }, kind, { name: stored }).length > 0);
  if (!known) return null;
  const pages = pageRows(context, siteId, window, since, listRows("page", paired), {
    days: (over, names, by) => reads.pairSeries(over, kind, stored, names, by),
    hours: (over) => store.hourPairs(over, kind, { name: stored }),
  }).map((row) => ({ ...row, mostNewVisits: false }));
  const marks = store.marks(siteId);
  return { today, range, site, kind, name, series, marks, pages, pagesSince: said };
}

export interface SourceOverAll {
  readonly today: string;
  readonly range: Range;
  readonly kind: PairKind;
  readonly name: string;
  /** The visits of every site that began with the source, added up. */
  readonly series: Series;
  /** The sites it was ever counted at, by visits, then host. */
  readonly sites: readonly { readonly site: Site; readonly series: Series }[];
}

/** One source over all sites; null when no site ever counted it. */
export function sourceOverAll(
  context: QueryContext,
  kind: PairKind,
  name: string,
  choice: RangeChoice,
): SourceOverAll | null {
  const known = context.store
    .sites()
    .filter((site) => sourceView(context, site.id, kind, name, choice) !== null)
    .map((site) => ({ site, first: addedDay(site.addedAt, context.timeZone) }));
  const earliest = known.map(({ first }) => first).sort()[0];
  if (earliest === undefined) return null;
  const window = windowOf(context, choice, earliest);
  const only = {
    dimension: kind,
    name: kind === "referrer" && name === DIRECT ? NO_NAME : name,
  } as const;
  const read = known.map(({ site, first }) => ({
    site,
    ...readSeries(context, site, window, first, only),
  }));
  const { today, range } = window;
  const days = sumDays(read.map((one) => one.days));
  const compared = sumCompared(read.map((one) => one.compared));
  const sites = read
    .map(({ site, series: own }) => ({ site, series: own }))
    .sort(
      (a, b) =>
        (b.series.visits ?? 0) - (a.series.visits ?? 0) || a.site.host.localeCompare(b.site.host),
    );
  return { today, range, kind, name, series: series(range, days, earliest, compared), sites };
}
