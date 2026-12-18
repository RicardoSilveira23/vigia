// The addresses of the dashboard's own pages: a site, a tab of it, the range and the measure kept
// (R72). Pure: no store, no markup.

import type { CheckId } from "./checks";
import type { RangeTarget } from "./range";
import {
  DEFAULT_GRAIN,
  DEFAULT_MEASURE,
  DEFAULT_TAB,
  type GrainName,
  type MeasureName,
  type Query,
  type TabName,
} from "./rules";

type OkQuery = Extract<Query, { ok: true }>;

export function sitePath(site: string): string {
  return `/site/${encodeURIComponent(site.toWellFormed())}`;
}

/** The range part of an address; the default range needs none. */
export function rangeParams(query: RangeTarget): string[] {
  if (query.range === "custom") return ["range=custom", `from=${query.from}`, `to=${query.to}`];
  // An end day needs its range written out, whatever the range is.
  if (query.end !== undefined) return [`range=${query.range}`, `end=${query.end}`];
  return query.range === "30d" ? [] : [`range=${query.range}`];
}

/** The query string that keeps the range and the measure in a link; defaults need none. */
export function rangeQuery(query: OkQuery): string {
  const params = rangeParams(query);
  if (query.measure !== DEFAULT_MEASURE) params.push(`measure=${query.measure}`);
  if (query.grain !== DEFAULT_GRAIN) params.push(`grain=${query.grain}`);
  return params.length === 0 ? "" : `?${params.join("&")}`;
}

/**
 * R72: the address of a tab of a site with the range, the measure and the path kept; a default
 * tab or measure adds no parameter. `measure` names another measure for a tile link. A path goes
 * with the Traffic tab and no measure only (R54), so any other link drops it; `page` names another.
 */
export function tabHref(
  path: string,
  query: OkQuery,
  tab: TabName,
  measure: MeasureName = query.measure,
  range: RangeTarget = query,
  page: string | undefined = query.page,
  grain: GrainName = query.grain,
  check?: CheckId,
): string {
  const params = rangeParams(range);
  if (tab !== DEFAULT_TAB) params.push(`tab=${tab}`);
  if (measure !== DEFAULT_MEASURE) params.push(`measure=${measure}`);
  if (grain !== DEFAULT_GRAIN) params.push(`grain=${grain}`);
  // R352: the check a row leads to takes the top of the Health band; no other link carries one.
  if (check !== undefined && tab === "health") params.push(`check=${check}`);
  if (page !== undefined && tab === DEFAULT_TAB && measure === DEFAULT_MEASURE) {
    params.push(`page=${encodeURIComponent(page.toWellFormed())}`);
  }
  // R165: the order of the Pages list is kept by every link that stays on that tab.
  if (tab === "pages" && page === undefined && query.order === "changed")
    params.push("order=changed");
  // R287: so does the text that narrows it.
  if (tab === "pages" && page === undefined && query.filter !== undefined)
    params.push(`filter=${encodeURIComponent(query.filter.toWellFormed())}`);
  return params.length === 0 ? path : `${path}?${params.join("&")}`;
}
