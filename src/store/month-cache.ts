// Sums of day counters over one calendar month, per site, dimension and value, held in memory.
// A month's counters change only when hits of that month are written, when the day totals are
// rebuilt, or when the site is removed; the store forgets the month, or everything, at each.
// Bounded by entries and by values held, the least recently used going first.

/** One value's figures over one month, and the last day of it with counts. */
export interface MonthSum {
  readonly pageViews: number;
  readonly visits: number;
  /** Day number of the last day with counts. */
  readonly lastDay: number;
}

/**
 * The values of one site, dimension and month. A complete entry holds every value with counts
 * that month; an incomplete one holds the values asked for so far, null for those with none.
 */
export interface MonthEntry {
  complete: boolean;
  readonly sums: Map<string, MonthSum | null>;
}

export const MONTH_CACHE_ENTRIES = 4_096;
export const MONTH_CACHE_VALUES = 250_000;

const keyOf = (siteId: number, dimension: number, month: string) =>
  `${siteId}:${dimension}:${month}`;

export class MonthCache {
  /** Each entry with the number of values it was counted with. */
  private readonly entries = new Map<string, { entry: MonthEntry; counted: number }>();
  private values = 0;

  constructor(
    private readonly maxEntries = MONTH_CACHE_ENTRIES,
    private readonly maxValues = MONTH_CACHE_VALUES,
  ) {}

  /** The entry, now the most recently used; undefined when none is held. */
  get(siteId: number, dimension: number, month: string): MonthEntry | undefined {
    const key = keyOf(siteId, dimension, month);
    const held = this.entries.get(key);
    if (held === undefined) return undefined;
    this.entries.delete(key);
    this.entries.set(key, held);
    return held.entry;
  }

  /**
   * Holds an entry, or holds it again after values were added to it, then drops the least
   * recently used past the bounds.
   */
  set(siteId: number, dimension: number, month: string, entry: MonthEntry): void {
    const key = keyOf(siteId, dimension, month);
    this.drop(key);
    this.entries.set(key, { entry, counted: entry.sums.size });
    this.values += entry.sums.size;
    this.trim();
  }

  /** Every dimension of one site and month: hits of that month were written. */
  forgetMonth(siteId: number, month: string): void {
    const tail = `:${month}`;
    const head = `${siteId}:`;
    for (const key of [...this.entries.keys()]) {
      if (key.startsWith(head) && key.endsWith(tail)) this.drop(key);
    }
  }

  forgetSite(siteId: number): void {
    const head = `${siteId}:`;
    for (const key of [...this.entries.keys()]) if (key.startsWith(head)) this.drop(key);
  }

  clear(): void {
    this.entries.clear();
    this.values = 0;
  }

  /** Entries and values held, for tests. */
  get size(): { entries: number; values: number } {
    return { entries: this.entries.size, values: this.values };
  }

  private drop(key: string): void {
    const held = this.entries.get(key);
    if (held === undefined) return;
    this.values -= held.counted;
    this.entries.delete(key);
  }

  private trim(): void {
    while (this.entries.size > this.maxEntries || this.values > this.maxValues) {
      const oldest = this.entries.keys().next().value;
      if (oldest === undefined) return;
      this.drop(oldest);
    }
  }
}

/** A run of days inside one calendar month; `whole` when it covers the month. */
export interface MonthPiece {
  readonly month: string;
  readonly from: number;
  readonly to: number;
  readonly whole: boolean;
}

const DAY_MS = 86_400_000;

/** The calendar month of a day number, `YYYY-MM`. */
export function monthOf(day: number): string {
  return new Date(day * DAY_MS).toISOString().slice(0, 7);
}

/** Day numbers `from` to `to` (both included) cut at month ends. */
export function monthPieces(from: number, to: number): MonthPiece[] {
  const out: MonthPiece[] = [];
  let at = from;
  while (at <= to) {
    const date = new Date(at * DAY_MS);
    const y = date.getUTCFullYear();
    const m = date.getUTCMonth();
    const first = Date.UTC(y, m, 1) / DAY_MS;
    const last = Date.UTC(y, m + 1, 0) / DAY_MS;
    const end = Math.min(last, to);
    out.push({
      month: monthOf(at),
      from: at,
      to: end,
      whole: at === first && end === last,
    });
    at = end + 1;
  }
  return out;
}
