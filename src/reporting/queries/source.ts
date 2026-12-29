// The figures of a source's screen (R414): the visits one referrer, campaign or country of a site
// brought, from the site's own counters, and the pages it is paired with, from the pairs. The two
// count different things, so the pages need not add up to the total. Reads only.
import type { Mark, PairKind, Site } from "../../store";
import { addedDay, type Range } from "../dates";
import { DIRECT, isSource, NO_NAME } from "./lists";
import { readUsual, type Usual } from "./read-usual";
import type { Series } from "./series";
import {
  findSite,
  hostsOf,
  type PageRow,
  pageRows,
  pairSpan,
  type QueryContext,
  type RangeChoice,
  readSeries,
  readsOf,
  stepOf,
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
  readonly usual: Usual;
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
  const side = { name: stored };
  const paired = span === null ? [] : reads.pairSeries(span, kind, side, stepOf(range));
  // A name can be known beside a page only: a site no longer listed was one of the instance (R411).
  const known =
    days.length > 0 ||
    paired.length > 0 ||
    wasCounted(context, site, first, today, only) ||
    (since <= today && reads.dayPairs({ siteId, from: since, to: today }, kind, side).length > 0);
  if (!known) return null;
  const pages = pageRows(context, siteId, window, since, paired, {
    days: (over, _names, by) => store.pairSeries(over, kind, side, by),
    hours: (over) => store.hourPairs(over, kind, side),
  }).map((row) => ({ ...row, mostNewVisits: false }));
  const marks = store.marks(siteId);
  const usual = readUsual(context, site, window, first, days, only);
  return { today, range, site, kind, name, series, usual, marks, pages, pagesSince: said };
}
