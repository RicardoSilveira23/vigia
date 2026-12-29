// The rows of a list and their order, which names lead to a source's screen and the "Most new visits" mark. Pure.

import { bareHost, THIS_SITE } from "../../ingest/rules/referrer";
import type { Dimension, NameDayFigures, PairKind } from "../../store";
import type { Range } from "../dates";
import { addUp, type BarVisits, isCounted, sumFigures } from "./series";

/** The row every list folds values it could not keep into (R21). */
export const OTHER = "Other";

export interface Row {
  readonly name: string;
  readonly visits: number;
  readonly pageViews: number;
}

/** A row with its visits for each bar of the range, which add up to its visits (R537). */
export interface ListRow extends Row {
  /** Oldest bar first; null for a bar no day of which was counted: never 0 (R535). */
  readonly days: BarVisits;
}

/** The name ingest stores a hit with no referrer or no campaign under. */
export const NO_NAME = "";
/** How a visit with no referrer is listed. */
export const DIRECT = "Direct";

/**
 * The name a list gives what is stored: no referrer is Direct; no campaign is null, since a campaign
 * list shows only campaigns. Others pass unchanged.
 */
export function listedName(dimension: Dimension, stored: string): string | null {
  if (stored !== NO_NAME) return stored;
  if (dimension === "referrer") return DIRECT;
  return dimension === "campaign" ? null : stored;
}

/**
 * A list from the figures of every name by day (by month on 12 months): named, added up over
 * `range`, and sorted. `first` is the first day they were counted. A row with no visits is left out
 * (a campaign first seen on a later hit of a visit): every listed row is someone's way in, and what
 * says how many are left counts only those.
 */
export function listRows(
  dimension: Dimension,
  figures: readonly NameDayFigures[],
  range: Range,
  first: string,
): ListRow[] {
  const none = range.buckets.map((bucket) => (isCounted(bucket.to, first) ? 0 : null));
  const bars = new Map(range.buckets.map((bucket, index) => [bucket.key, index]));
  const barOf = (day: string) => bars.get(range.length === "12m" ? day.slice(0, 7) : day);
  const rows = new Map<string, { visits: number; pageViews: number; days: (number | null)[] }>();
  for (const { name: stored, day, visits, pageViews } of figures) {
    const name = listedName(dimension, stored);
    const bar = barOf(day);
    if (name === null || bar === undefined || !isCounted(day, first)) continue;
    let row = rows.get(name);
    if (row === undefined) {
      row = { visits: 0, pageViews: 0, days: [...none] };
      rows.set(name, row);
    }
    row.visits += visits;
    row.pageViews += pageViews;
    row.days[bar] = (row.days[bar] ?? 0) + visits;
  }
  return sortRows(
    [...rows].filter(([, row]) => row.visits > 0).map(([name, row]) => ({ name, ...row })),
  );
}

/**
 * Whether a listed name leads to a source's screen (R415): not Other, nor a referrer that is the
 * site itself or another site of the instance (`hosts`), whichever way its host is written.
 */
export function isSource(kind: PairKind, name: string, hosts: readonly string[]): boolean {
  if (name === NO_NAME || name === OTHER) return false;
  if (kind !== "referrer") return true;
  return name !== THIS_SITE && !hosts.some((host) => bareHost(host) === bareHost(name));
}

function byName(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Sorts by visits (most first), then name, with Other last (R44). Returns a new array. */
export function sortRows<T extends Row>(rows: readonly T[]): T[] {
  return [...rows].sort((a, b) => {
    const aOther = a.name === OTHER;
    const bOther = b.name === OTHER;
    if (aOther !== bOther) return aOther ? 1 : -1;
    if (a.visits !== b.visits) return b.visits - a.visits;
    return byName(a.name, b.name);
  });
}

/**
 * The key with the largest rise in visits from `before` to `now`, the first by name on a tie;
 * null when nothing rose (R57). Other is never marked: it names no one page. A key missing from `before` had 0 visits then. Callers pass
 * an empty `before` only when the range before was counted; otherwise no rise can be named.
 */
export function mostNewVisits(
  now: ReadonlyMap<string, number>,
  before: ReadonlyMap<string, number>,
): string | null {
  let best: string | null = null;
  let bestRise = 0;
  for (const [key, visits] of now) {
    if (key === OTHER) continue;
    const rise = visits - (before.get(key) ?? 0);
    // A tie needs a best already, so it is a rise above 0.
    if (rise > bestRise || (rise === bestRise && best !== null && byName(key, best) < 0)) {
      best = key;
      bestRise = rise;
    }
  }
  return best;
}

/**
 * A sorted list cut to at most `limit` rows: past it, the rows after the first `limit - 1` that
 * are not Other fold into one Other row, last (R44), day by day too. `folded` says whether any row
 * was folded.
 */
export function capRows(
  rows: readonly ListRow[],
  limit: number,
): { rows: ListRow[]; folded: boolean } {
  if (rows.length <= limit) return { rows: [...rows], folded: false };
  const kept = rows.filter((row) => row.name !== OTHER).slice(0, Math.max(0, limit - 1));
  const keep = new Set(kept);
  const rest = rows.filter((row) => !keep.has(row));
  const other = { name: OTHER, ...sumFigures(rest), days: addUp(rest.map((row) => row.days)) };
  return { rows: [...kept, other], folded: true };
}
