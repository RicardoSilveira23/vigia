// The rows of a list and their order, which names lead to a source's screen and the "Most new visits" mark. Pure.

import { bareHost, THIS_SITE } from "../../ingest/rules/referrer";
import type { Dimension, NameDayFigures, NameFigures, PairKind } from "../../store";
import type { Range } from "../dates";
import { addUp, type BarVisits, type Changed, isCounted, sumFigures } from "./series";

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

/** A row with its change, in two parts when it is of several sites (R513). */
export interface ChangedRow extends ListRow, Changed {}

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

interface Tally {
  visits: number;
  pageViews: number;
  readonly days: (number | null)[];
  /** The two sides of a change and the visits that have none, as in Changed. */
  compared: number;
  previous: number;
  fresh: number;
}

/** Figures added up by listed name, bar by bar. `first` is the first day they were counted. */
function tallies(dimension: Dimension, range: Range, first: string | null) {
  const none = range.buckets.map((bucket) => (isCounted(bucket.to, first) ? 0 : null));
  const bars = new Map(range.buckets.map((bucket, index) => [bucket.key, index]));
  const barOf = (day: string) => bars.get(range.length === "12m" ? day.slice(0, 7) : day);
  const rows = new Map<string, Tally>();
  /** The row of a stored name; null for one that is not listed. */
  const rowOf = (stored: string): Tally | null => {
    const name = listedName(dimension, stored);
    if (name === null) return null;
    let row = rows.get(name);
    if (row === undefined) {
      row = { visits: 0, pageViews: 0, days: [...none], compared: 0, previous: 0, fresh: 0 };
      rows.set(name, row);
    }
    return row;
  };
  /** Adds figures of the range to their row, and gives it back. */
  const add = ({ name, day, visits, pageViews }: NameDayFigures): Tally | null => {
    const bar = barOf(day);
    if (bar === undefined || !isCounted(day, first)) return null;
    const row = rowOf(name);
    if (row === null) return null;
    row.visits += visits;
    row.pageViews += pageViews;
    row.days[bar] = (row.days[bar] ?? 0) + visits;
    return row;
  };
  return { rows, rowOf, add };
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
  first: string | null,
): ListRow[] {
  const { rows, add } = tallies(dimension, range, first);
  for (const row of figures) add(row);
  return sortRows(
    [...rows]
      .filter(([, row]) => row.visits > 0)
      .map(([name, { visits, pageViews, days }]) => ({ name, visits, pageViews, days })),
  );
}

/** What one site counted by name. */
export interface SiteFigures {
  /** The first day they were counted. */
  readonly first: string;
  /** Over the range, by day, or by month on 12 months. */
  readonly figures: readonly NameDayFigures[];
  /** What the change compares beside them (R403); null when none can be shown (R404). */
  readonly compared: {
    /** Of the span before. */
    readonly before: readonly NameFigures[];
    /** Of the range, but with nothing to compare them with: its running hour. */
    readonly leftOut: readonly NameFigures[];
  } | null;
}

/**
 * Every name that some of `sites` counted in the range or in the span before, rows of the same name
 * added up (R541a), in no order. One that fell to 0 is among them: a list leaves it out, see
 * cutRows. A bar is null only when none of the sites was counted.
 */
export function changedRows(
  dimension: Dimension,
  sites: readonly SiteFigures[],
  range: Range,
): ChangedRow[] {
  const since = sites.map((site) => site.first).sort()[0] ?? null;
  const { rows, rowOf, add } = tallies(dimension, range, since);
  for (const { figures, compared } of sites) {
    for (const figure of figures) {
      const row = add(figure);
      if (row === null) continue;
      if (compared === null) row.fresh += figure.visits;
      else row.compared += figure.visits;
    }
    for (const { name, visits } of compared?.leftOut ?? []) {
      const row = rowOf(name);
      if (row !== null) row.compared -= visits;
    }
    for (const { name, visits } of compared?.before ?? []) {
      const row = rowOf(name);
      if (row !== null) row.previous += visits;
    }
  }
  const hasChange = sites.some((site) => site.compared !== null);
  return [...rows].map(([name, { visits, pageViews, days, compared, previous, fresh }]) => ({
    name,
    visits,
    pageViews,
    days,
    comparedVisits: hasChange ? compared : null,
    previousVisits: hasChange ? previous : null,
    newVisits: fresh,
    since,
  }));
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

/**
 * Sorts by visits (most first), then name, with Other last (R44). Returns a new array. `keyOf` gives
 * what stands for the name where rows of several sites can have the same one.
 */
export function sortRows<T extends Row>(
  rows: readonly T[],
  keyOf: (row: T) => string = (row) => row.name,
): T[] {
  return [...rows].sort((a, b) => {
    const aOther = a.name === OTHER;
    const bOther = b.name === OTHER;
    if (aOther !== bOther) return aOther ? 1 : -1;
    if (a.visits !== b.visits) return b.visits - a.visits;
    return byName(keyOf(a), keyOf(b));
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

/** The fewest visits a page moved by to be listed for it, and the most pages of such a list (R541b). */
const LEAST_MOVE = 3;
const MOST_MOVED = 5;

/**
 * The rows whose visits rose and fell most, the largest change first, then by `keyOf` (R541b): out
 * of every row of changedRows, those at 0 now included. Other names no one page.
 */
export function mostMoved<T extends ChangedRow>(
  rows: readonly T[],
  keyOf: (row: T) => string,
): { rose: T[]; fell: T[] } {
  const moves = rows.flatMap((row) =>
    row.name === OTHER || row.comparedVisits === null || row.previousVisits === null
      ? []
      : [{ row, by: row.comparedVisits - row.previousVisits }],
  );
  const most = (sign: 1 | -1) =>
    moves
      .filter(({ by }) => by * sign >= LEAST_MOVE)
      .sort((a, b) => (b.by - a.by) * sign || byName(keyOf(a.row), keyOf(b.row)))
      .slice(0, MOST_MOVED)
      .map(({ row }) => row);
  return { rose: most(1), fell: most(-1) };
}

/** Rows folded into one Other, day by day too. */
function foldRows(rows: readonly ListRow[]): ListRow {
  return { name: OTHER, ...sumFigures(rows), days: addUp(rows.map((row) => row.days)) };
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
  return { rows: [...kept, foldRows(rows.filter((row) => !keep.has(row)))], folded: true };
}

/** The sum of the figures there are; null for none. */
function sumKnown(list: readonly (number | null)[]): number | null {
  const known = list.filter((visits) => visits !== null);
  return known.length === 0 ? null : known.reduce((sum, visits) => sum + visits, 0);
}

/** The changes of rows added up, each part apart (R513). */
function sumChanged(rows: readonly Changed[]): Changed {
  const since = rows.map((row) => row.since).filter((day) => day !== null);
  return {
    comparedVisits: sumKnown(rows.map((row) => row.comparedVisits)),
    previousVisits: sumKnown(rows.map((row) => row.previousVisits)),
    newVisits: rows.reduce((sum, row) => sum + row.newVisits, 0),
    since: since.sort()[0] ?? null,
  };
}

/**
 * The list a screen shows of changedRows: those with visits, sorted, at most `limit` with one Other
 * last, which several sites can each have. What does not fit folds into it, and with that what fell
 * to 0, so that its change is that of every visit outside the rows above. `other` makes the folded
 * row one of the list's own.
 */
export function cutRows<T extends ChangedRow>(
  rows: readonly T[],
  limit: number,
  other: (folded: ChangedRow) => T,
  keyOf?: (row: T) => string,
): T[] {
  const named = sortRows(
    rows.filter((row) => row.name !== OTHER && row.visits > 0),
    keyOf,
  );
  const others = rows.filter((row) => row.name === OTHER);
  const fits = named.length + (sumFigures(others).visits > 0 ? 1 : 0) <= limit;
  const kept = fits ? named : named.slice(0, Math.max(0, limit - 1));
  const keep = new Set(kept);
  const rest = fits ? others : rows.filter((row) => !keep.has(row));
  const folded = { ...foldRows(rest), ...sumChanged(rest) };
  return folded.visits > 0 ? [...kept, other(folded)] : kept;
}
