// List order, which names lead to a source's screen and the "Most new visits" mark. Pure.

import { bareHost, THIS_SITE } from "../../ingest/rules/referrer";
import type { PairKind } from "../../store";

/** The row every list folds values it could not keep into (R21). */
export const OTHER = "Other";

export interface Row {
  readonly name: string;
  readonly visits: number;
  readonly pageViews: number;
}

/** The name ingest stores a hit with no referrer or no campaign under. */
export const NO_NAME = "";
/** How a visit with no referrer is listed. */
export const DIRECT = "Direct";

/**
 * Names the "none" row of a list: no referrer becomes Direct (added to a row already named so);
 * no campaign is left out, since a campaign list shows only campaigns. Others pass unchanged.
 */
export function namedRows(dimension: string, rows: readonly Row[]): Row[] {
  if (dimension === "campaign") return rows.filter((row) => row.name !== NO_NAME);
  if (dimension !== "referrer") return [...rows];
  const out: Row[] = [];
  let found = false;
  let visits = 0;
  let pageViews = 0;
  for (const row of rows) {
    if (row.name !== NO_NAME && row.name !== DIRECT) out.push(row);
    else {
      found = true;
      visits += row.visits;
      pageViews += row.pageViews;
    }
  }
  if (found) out.push({ name: DIRECT, visits, pageViews });
  return out;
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
 * are not Other fold into one Other row, last (R44). `folded` says whether any row was folded.
 */
export function capRows(rows: readonly Row[], limit: number): { rows: Row[]; folded: boolean } {
  if (rows.length <= limit) return { rows: [...rows], folded: false };
  const kept = rows.filter((row) => row.name !== OTHER).slice(0, Math.max(0, limit - 1));
  const keep = new Set(kept);
  let visits = 0;
  let pageViews = 0;
  for (const row of rows) {
    if (keep.has(row)) continue;
    visits += row.visits;
    pageViews += row.pageViews;
  }
  return { rows: [...kept, { name: OTHER, visits, pageViews }], folded: true };
}
