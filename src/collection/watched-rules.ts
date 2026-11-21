import { dayIso, dayKey } from "./store";
import { type Chunk, DAY_MS } from "./window";

// Rules for the watched paths (R9). Plain functions with no I/O.

/** A query for a watched path spans at most this many days (and never more than Cloudflare allows). */
export const MAX_BLOCK_DAYS = 31;

export type Pattern =
  | { readonly kind: "exact"; readonly value: string }
  | { readonly kind: "prefix"; readonly value: string };

/**
 * A configured path: exact, or a prefix when it ends in `*`. A `*` anywhere else is no pattern the
 * collector knows, so there is none (the configuration loader rejects it before it gets here).
 */
export function parsePattern(configured: string): Pattern | undefined {
  if (configured.endsWith("*")) {
    const value = configured.slice(0, -1);
    return value.includes("*") ? undefined : { kind: "prefix", value };
  }
  return configured.includes("*") ? undefined : { kind: "exact", value: configured };
}

/** Escapes the characters that mean something in a LIKE value: the backslash, `%` and `_`. */
export function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, (c) => `\\${c}`);
}

/** The LIKE value that matches every path starting with `prefix`. */
export function prefixLike(prefix: string): string {
  return `${escapeLike(prefix)}%`;
}

export type StatusClass = "s2xx" | "s3xx" | "s4xx" | "s5xx";

/** The class of a status from 200 to 599; any other status is not counted. */
export function statusClass(status: number): StatusClass | undefined {
  if (!Number.isInteger(status) || status < 200 || status > 599) return undefined;
  return (["s2xx", "s3xx", "s4xx", "s5xx"] as const)[Math.floor(status / 100) - 2];
}

export interface StatusGroup {
  readonly status: number;
  readonly count: number;
  readonly sampleInterval: number;
}

export interface ClassCounts {
  readonly s2xx: number;
  readonly s3xx: number;
  readonly s4xx: number;
  readonly s5xx: number;
  readonly sampled: boolean;
}

/** One day's counts by class. No group at all gives zeros: a quiet day is still a known day. */
export function sumByClass(groups: readonly StatusGroup[]): ClassCounts {
  const sums = { s2xx: 0, s3xx: 0, s4xx: 0, s5xx: 0 };
  for (const g of groups) {
    const cls = statusClass(g.status);
    if (cls !== undefined) sums[cls] += g.count;
  }
  return { ...sums, sampled: groups.some((g) => g.sampleInterval > 1) };
}

/**
 * The days a watched path needs: yesterday and today (R12), and every planned day without a
 * whole-day marker, so a path added later is filled as far back as the plan reaches.
 */
export function neededChunks(input: {
  readonly chunks: readonly Chunk[];
  readonly replace: Chunk | undefined;
  readonly key: string;
  readonly existing: ReadonlySet<string>;
}): Chunk[] {
  const { replace } = input;
  return input.chunks.filter((chunk) => {
    const day = dayIso(chunk.start);
    const recent =
      replace !== undefined && day >= dayIso(replace.start) && day < dayIso(replace.end);
    return recent || !input.existing.has(dayKey(input.key, day));
  });
}

/** Groups of days, oldest first, each spanning less than `maxMs` (a day under it, so an exact-limit period is never asked) from its first start to its last end. */
export function blocksOf(chunks: readonly Chunk[], maxMs: number): Chunk[][] {
  const limit = Math.max(DAY_MS, Math.min(maxMs - DAY_MS, MAX_BLOCK_DAYS * DAY_MS));
  const out: Chunk[][] = [];
  for (const chunk of chunks) {
    const last = out[out.length - 1];
    const first = last?.[0];
    if (
      last !== undefined &&
      first !== undefined &&
      chunk.end.getTime() - first.start.getTime() <= limit
    ) {
      last.push(chunk);
    } else {
      out.push([chunk]);
    }
  }
  return out;
}
