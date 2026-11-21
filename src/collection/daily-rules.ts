import { dayIso, dayKey } from "./store";
import { type Chunk, DAY_MS, floorDay, floorHour } from "./window";

// Rules for the daily breakdowns. Plain functions with no I/O.

/** Stored strings are cut to this many characters (R19). */
export const MAX_VALUE_CHARS = 512;

export interface DailyPlan {
  /** One window per UTC day, oldest first. A day ends at its end or at the last completed hour. */
  readonly chunks: readonly Chunk[];
  /** The days whose stored rows are replaced (R12): `start` is the first day, `end` the day after. */
  readonly replace: Chunk | undefined;
}

/**
 * Days to fetch (R11, R12): every day from the oldest reachable one to today that lacks a marker
 * for a site, plus yesterday and today. A day that begins before `oldest` would be partial and is
 * skipped, and so is a day with no completed hour yet.
 */
export function planDays(input: {
  readonly now: Date;
  readonly oldest: Date;
  readonly sites: readonly string[];
  readonly existing: ReadonlySet<string>;
}): DailyPlan {
  const end = floorHour(input.now).getTime();
  const today = floorDay(input.now).getTime();
  const first = Math.ceil(input.oldest.getTime() / DAY_MS) * DAY_MS;
  const wanted = new Set<number>([today - DAY_MS, today]);
  for (let day = first; day <= today; day += DAY_MS) {
    const iso = dayIso(new Date(day));
    if (input.sites.some((site) => !input.existing.has(dayKey(site, iso)))) wanted.add(day);
  }
  const chunks: Chunk[] = [];
  for (const day of [...wanted].sort((a, b) => a - b)) {
    if (day < input.oldest.getTime()) continue;
    const stop = Math.min(day + DAY_MS, end);
    if (day < stop) chunks.push({ start: new Date(day), end: new Date(stop) });
  }
  const recent = chunks.filter((c) => c.start.getTime() >= today - DAY_MS);
  const firstRecent = recent[0];
  const lastRecent = recent[recent.length - 1];
  const replace =
    firstRecent === undefined || lastRecent === undefined
      ? undefined
      : { start: firstRecent.start, end: new Date(lastRecent.start.getTime() + DAY_MS) };
  return { chunks, replace };
}

/**
 * Cuts a string to `MAX_VALUE_CHARS` code points, so that a surrogate pair is never split (R19).
 * An unpaired surrogate becomes U+FFFD, as the store would make it, so that two values the store
 * cannot tell apart are merged here rather than colliding on its key.
 */
export function truncate(value: string): string {
  // A string of at most this many UTF-16 units has at most this many code points.
  if (value.length <= MAX_VALUE_CHARS) return value.toWellFormed();
  return Array.from(value.toWellFormed()).slice(0, MAX_VALUE_CHARS).join("");
}

/** A path without its query string or fragment (R18), cut to length (R19). */
export function normalizePath(path: string): string {
  const cut = path.search(/[?#]/);
  return truncate(cut === -1 ? path : path.slice(0, cut));
}

/** The key of a breakdown value Cloudflare reports as empty (no referrer, no country). */
export const NONE = "(none)";

/**
 * The host of a referrer, lowercase and cut to length (R18, R19): never a scheme, user, port, path,
 * query or fragment. An empty value is `NONE`. A value that holds no usable host is undefined, and
 * its count falls into "other".
 */
export function referrerHost(raw: string): string | undefined {
  const value = raw.trim();
  if (value === "") return NONE;
  const authority = value.replace(/^[a-z][a-z0-9+.-]*:\/\//i, "").split(/[/?#]/, 1)[0] ?? "";
  const host = authority
    .slice(authority.lastIndexOf("@") + 1)
    .replace(/:\d*$/, "")
    .replace(/\.$/, "")
    .toLowerCase();
  // Only the characters of a hostname (or a bracketed IPv6 literal) are kept: anything else, such as
  // markup, an escape or a stray separator, is not a host.
  if (!/^(?:[a-z0-9.-]+|\[[0-9a-f:.]+\])$/.test(host)) return undefined;
  // "...", "-" and the like are no host either.
  if (!/[a-z0-9]/.test(host)) return undefined;
  return truncate(host);
}

export interface Entry {
  readonly value: string;
  readonly requests: number;
  readonly sampled: boolean;
}

export interface Capped {
  readonly kept: readonly Entry[];
  /** What the kept values leave of the day's total, or undefined when nothing is left. */
  readonly other: { readonly requests: number; readonly sampled: boolean } | undefined;
  /** The day's total: the given one, or the sum of the kept values when none is given. */
  readonly total: number;
  /** True when the total or any kept value is sampled (R20). */
  readonly sampled: boolean;
}

/**
 * Merges equal values (counts add, sampled if any is), ranks by count then value, keeps the first
 * `limit` (R5). With a `total`, the rest becomes one "other" count, never below zero.
 */
export function capBreakdown(
  entries: readonly Entry[],
  limit: number,
  total?: { readonly requests: number; readonly sampled: boolean },
): Capped {
  const merged = new Map<string, Entry>();
  for (const e of entries) {
    const known = merged.get(e.value);
    merged.set(
      e.value,
      known === undefined
        ? e
        : {
            value: e.value,
            requests: known.requests + e.requests,
            sampled: known.sampled || e.sampled,
          },
    );
  }
  const kept = [...merged.values()]
    .sort((a, b) => b.requests - a.requests || (a.value < b.value ? -1 : a.value > b.value ? 1 : 0))
    .slice(0, limit);
  const keptSum = kept.reduce((sum, e) => sum + e.requests, 0);
  const sampled = (total?.sampled ?? false) || kept.some((e) => e.sampled);
  if (total === undefined) return { kept, other: undefined, total: keptSum, sampled };
  const rest = Math.max(0, total.requests - keptSum);
  return {
    kept,
    other: rest > 0 ? { requests: rest, sampled } : undefined,
    total: Math.max(total.requests, keptSum),
    sampled,
  };
}
