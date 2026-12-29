// How the screens say a change, a share and the name of a row or a page. Plain functions, no I/O.

import { DIRECT, NO_NAME, type Row } from "../queries/lists";
import type { Series } from "../queries/series";
import { formatDay, rowFigure } from "./format";

/** A change in visits: the difference of the compared spans, and the visits of the span before. */
export interface Change {
  readonly diff: number;
  readonly before: number;
}

/** Of a site in a list, until it was visited once. */
export const WAITS = "Waiting for its first visit";

type Compared = Pick<Series, "comparedVisits" | "previousVisits">;
type Counted = Compared & Pick<Series, "since">;

/** The change of a series over its compared spans (R403); null when there is none (R404, R405). */
export function changeOf({ comparedVisits, previousVisits }: Compared): Change | null {
  if (comparedVisits === null || previousVisits === null) return null;
  return { diff: comparedVisits - previousVisits, before: previousVisits };
}

/** The colour of a change: only from 3 visits and a tenth of the visits before (R511). */
export function changeTone({ diff, before }: Change): "up" | "down" | null {
  const size = Math.abs(diff);
  if (size < 3 || size * 10 < before) return null;
  return diff > 0 ? "up" : "down";
}

/**
 * "86 more", "6 fewer" or "the same" (R510). `figure` writes the number: pass formatNumber for a
 * spoken name, which is in full (R517).
 */
export function changeWords(diff: number, figure: (value: number) => string = rowFigure): string {
  if (diff === 0) return "the same";
  return `${figure(Math.abs(diff))} ${diff > 0 ? "more" : "fewer"}`;
}

/** Whether counting began on a day of the range, so that nothing stands before it (R512). */
function beganIn(since: string | null, range: { from: string; to: string }): since is string {
  return since !== null && since >= range.from && since <= range.to;
}

/** A row's change: the change, "new" when counting began inside the range, else nothing (R512). */
export function rowChangeWords(series: Counted, range: { from: string; to: string }): string {
  const change = changeOf(series);
  if (change !== null) return changeWords(change.diff);
  return beganIn(series.since, range) ? "new" : "";
}

/**
 * A screen's change, or why it has none (R512): "Counted since 28 Nov" (with the year when it is
 * not today's) or "Nothing earlier to compare with". `today` is `YYYY-MM-DD`.
 */
export function screenChangeWords(
  series: Counted,
  range: { from: string; to: string },
  today: string,
): string {
  const change = changeOf(series);
  if (change !== null) return changeWords(change.diff);
  if (!beganIn(series.since, range)) return "Nothing earlier to compare with";
  return `Counted since ${formatDay(Date.parse(series.since), "UTC", Date.parse(today))}`;
}

/** What is said of a change: its first part, and the visits that have none, over several sites. */
export interface TwoParts {
  readonly moved: string;
  readonly added: string | null;
}

/**
 * A change over several sites in two parts, "99 more" and "and 817 new" (R513). `change` is that of
 * the sites that have one; `newVisits` the sum of the visits of those that have none. Without such
 * visits there is no second part. When no site has a change, say screenChangeWords instead.
 */
export function sitesChangeWords(
  change: Change,
  newVisits: number,
  figure: (value: number) => string = rowFigure,
): TwoParts {
  return {
    moved: changeWords(change.diff, figure),
    added: newVisits > 0 ? `and ${figure(newVisits)} new` : null,
  };
}

/**
 * What a row says of its change, of one site or of several (R510, R512); no words when it has nothing
 * to say. Of several sites it is the change of those that have one: the others stand under the main
 * figure (R513). A row that had no visits before, nor has any now on the sites that were counted then,
 * is new. `figure` as in changeWords.
 */
export function rowWords(
  row: Counted & Pick<Series, "newVisits">,
  range: { from: string; to: string },
  figure: (value: number) => string = rowFigure,
): string {
  const change = changeOf(row);
  if (change === null) return rowChangeWords(row, range);
  if (change.diff === 0 && change.before === 0 && row.newVisits > 0) return "new";
  return changeWords(change.diff, figure);
}

/** A site whose visits have no change, and its first counted day. */
export interface NewSite {
  readonly host: string;
  readonly since: string;
}

/** The longest line that fits under the main figure of a phone. */
const LINE = 46;

/**
 * The second part of a change over several sites, with the sites it is of (R513): "and 473 from
 * app.example.com, new on 28 Nov". A long name is left out, and more than one site are only counted.
 */
export function newSitesWords(
  newVisits: number,
  sites: readonly NewSite[],
  today: string,
): string | null {
  const [site] = sites;
  if (newVisits === 0 || site === undefined) return null;
  const visits = `and ${rowFigure(newVisits)} from`;
  if (sites.length > 1) return `${visits} ${sites.length} new sites`;
  const day = formatDay(Date.parse(site.since), "UTC", Date.parse(today));
  const named = `${visits} ${site.host}, new on ${day}`;
  return named.length > LINE ? `${visits} a site new on ${day}` : named;
}

/** A part of a whole in whole percent; above nothing and under 1 % is "under 1%" (R515). */
export function share(part: number, whole: number): string {
  const percent = whole > 0 ? (part / whole) * 100 : 0;
  if (percent > 0 && percent < 1) return "under 1%";
  return `${Math.round(percent)}%`;
}

export type ListKind = "referrer" | "campaign" | "country" | "size" | "browser" | "system" | "page";

/**
 * What the shares of a list are parts of (R515): all visits of the scope for campaigns and pages,
 * which not every visit has one of or has only one of; else the list's own sum. `rows` are all the
 * list's rows, not only those shown.
 */
export function shareWhole(
  kind: ListKind,
  rows: readonly Pick<Row, "visits">[],
  visits: number,
): number {
  if (kind === "campaign" || kind === "page") return visits;
  return rows.reduce((sum, row) => sum + row.visits, 0);
}

/**
 * The name a row of a list shows: no referrer is "Typed or unknown" (R516). Screen sizes keep the
 * names they are stored under (R19); a country's name comes from its code elsewhere.
 */
export function listName(kind: ListKind, name: string): string {
  if (kind === "referrer" && (name === DIRECT || name === NO_NAME)) return "Typed or unknown";
  return name;
}

/**
 * The two lines that name a page (R518): its title over its address, or without a title its path
 * over the host, a root page being "Home page". In a list over all sites a root page is its host
 * over "Home page".
 */
export function pageName(
  { host, path, title }: { host: string; path: string; title: string | null },
  overAll = false,
): { readonly name: string; readonly under: string } {
  if (overAll && path === "/") return { name: host, under: "Home page" };
  if (title === null || title === "")
    return { name: path === "/" ? "Home page" : path, under: host };
  return { name: title, under: path === "/" ? host : `${host}${path}` };
}
