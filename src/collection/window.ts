import { hourIso, hourKey } from "./store";

export const HOUR_MS = 3_600_000;
export const DAY_MS = 86_400_000;

export function floorHour(date: Date): Date {
  return new Date(Math.floor(date.getTime() / HOUR_MS) * HOUR_MS);
}

export function ceilHour(date: Date): Date {
  return new Date(Math.ceil(date.getTime() / HOUR_MS) * HOUR_MS);
}

export function floorDay(date: Date): Date {
  return new Date(Math.floor(date.getTime() / DAY_MS) * DAY_MS);
}

export interface Chunk {
  readonly start: Date;
  readonly end: Date;
}

export interface Plan {
  /** At most one UTC day each, oldest first. */
  readonly chunks: readonly Chunk[];
  /** The period whose stored rows are replaced (R12), when there is one. */
  readonly replace: Chunk | undefined;
}

/**
 * Plain function (R11, R12). The window runs from `oldest` (a whole hour) to the last completed
 * hour. The days to fetch are those holding a missing hour, plus the current and previous day.
 */
export function planWindow(input: {
  readonly now: Date;
  readonly oldest: Date;
  readonly sites: readonly string[];
  readonly existing: ReadonlySet<string>;
}): Plan {
  const start = input.oldest;
  const end = floorHour(input.now);
  const days = new Set<number>();
  for (let h = start.getTime(); h < end.getTime(); h += HOUR_MS) {
    const iso = hourIso(new Date(h));
    if (input.sites.some((site) => !input.existing.has(hourKey(site, iso)))) {
      days.add(floorDay(new Date(h)).getTime());
    }
  }
  const today = floorDay(input.now).getTime();
  days.add(today);
  days.add(today - DAY_MS);

  const chunks: Chunk[] = [];
  for (const day of [...days].sort((a, b) => a - b)) {
    const s = Math.max(day, start.getTime());
    const e = Math.min(day + DAY_MS, end.getTime());
    if (s < e) chunks.push({ start: new Date(s), end: new Date(e) });
  }
  const from = Math.max(today - DAY_MS, start.getTime());
  const replace = from < end.getTime() ? { start: new Date(from), end } : undefined;
  return { chunks, replace };
}
