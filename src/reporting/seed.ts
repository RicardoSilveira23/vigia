// Fills a store with made-up traffic for the tests and for `bun run perf`. Every figure is a pure
// function of the site and the hour (or the day), so a test can recompute what a page must show.
// `bun run preview` has its own, more lifelike seed (`src/preview-seed.ts`).
import { dayIso, hourIso, type Store } from "../collection/store";
import { DAY_MS, HOUR_MS } from "../collection/window";

export type Measure = "visits" | "pageViews" | "requests" | "bytes" | "cachedRequests";

export interface SeedOptions {
  readonly sites: readonly string[];
  /** Hours from `from` up to, not including, `to`. */
  readonly from: Date;
  readonly to: Date;
  /** A site whose per-site data begins later than `from`. */
  readonly siteStart?: Readonly<Record<string, Date>>;
  /** Hours (ISO) left out for every site. */
  readonly missingHours?: readonly string[];
  /** Days (`YYYY-MM-DD`) left out for every site. */
  readonly missingDays?: readonly string[];
  /** Days a site holds a sampled row for. */
  readonly sampledDays?: readonly { readonly site: string; readonly day: string }[];
  /** Zone days from `zoneFrom` up to, not including, `zoneTo`. */
  readonly zoneFrom?: Date;
  readonly zoneTo?: Date;
  readonly missingZoneDays?: readonly string[];
}

export interface Figures {
  readonly visits: number;
  readonly pageViews: number;
  readonly requests: number;
  readonly bytes: number;
  readonly cachedRequests: number;
}

function siteSalt(site: string): number {
  let salt = 0;
  for (let i = 0; i < site.length; i++) salt = (salt * 31 + site.charCodeAt(i)) % 1009;
  return salt;
}

/** The figures of one site and hour. Never zero, so that a zero on a page is a bug. */
export function seedFigures(site: string, hour: string): Figures {
  const t = Math.floor(Date.parse(hour) / HOUR_MS);
  const k = siteSalt(site);
  const requests = 100 + ((t * 31 + k * 17) % 97);
  return {
    visits: 5 + ((t * 7 + k * 3) % 19),
    pageViews: 20 + ((t * 11 + k * 5) % 41),
    requests,
    bytes: requests * 1000,
    cachedRequests: Math.floor(requests / 2),
  };
}

/** The whole-zone figures of one day. */
export function seedZoneFigures(day: string) {
  const t = Math.floor(Date.parse(day) / DAY_MS);
  return {
    requests: 90_000 + ((t * 37) % 5_003),
    pageViews: 30_000 + ((t * 13) % 3_001),
    uniques: 2_000 + ((t * 17) % 701),
  };
}

/** The hours (ISO) written for one site, in order. */
export function seededHours(options: SeedOptions, site: string): string[] {
  const start = Math.max(options.from.getTime(), options.siteStart?.[site]?.getTime() ?? 0);
  const result: string[] = [];
  for (let t = start; t < options.to.getTime(); t += HOUR_MS) {
    const hour = hourIso(new Date(t));
    if (options.missingHours?.includes(hour) || options.missingDays?.includes(hour.slice(0, 10))) {
      continue;
    }
    result.push(hour);
  }
  return result;
}

/** The days (`YYYY-MM-DD`) written to the zone series, in order. */
export function seededZoneDays(options: SeedOptions): string[] {
  if (options.zoneFrom === undefined || options.zoneTo === undefined) return [];
  const result: string[] = [];
  for (let t = options.zoneFrom.getTime(); t < options.zoneTo.getTime(); t += DAY_MS) {
    const day = dayIso(new Date(t));
    if (!options.missingZoneDays?.includes(day)) result.push(day);
  }
  return result;
}

/**
 * What a page must show for the stored hours of one site from `from` up to, not including, `to`:
 * the sum, or null when none is stored there.
 */
export function expectedTotal(
  options: SeedOptions,
  site: string,
  measure: Measure,
  from: Date,
  to: Date,
): number | null {
  let sum: number | null = null;
  for (const hour of seededHours(options, site)) {
    const t = Date.parse(hour);
    if (t >= from.getTime() && t < to.getTime())
      sum = (sum ?? 0) + seedFigures(site, hour)[measure];
  }
  return sum;
}

/** What a page must show for one site and one bucket (an hour, a day `YYYY-MM-DD` or a month `YYYY-MM`). */
export function expectedBucket(
  options: SeedOptions,
  site: string,
  measure: Measure,
  prefix: string,
): number | null {
  let sum: number | null = null;
  for (const hour of seededHours(options, site)) {
    if (hour.startsWith(prefix)) sum = (sum ?? 0) + seedFigures(site, hour)[measure];
  }
  return sum;
}

export function seedTraffic(store: Store, options: SeedOptions): void {
  for (const site of options.sites) {
    const rows = seededHours(options, site).map((hour) => ({
      site,
      hour,
      ...seedFigures(site, hour),
    }));
    store.writeHourly(rows, undefined);
  }
  for (const { site, day } of options.sampledDays ?? []) {
    // A sampled marker for the day, written through the store's own interface; its one request is
    // the "other" row, so that the rows add up to the total.
    store.writeDaily(
      "path",
      [{ site, day, other: true, value: "", requests: 1, sampled: true }],
      [{ site, day, total: 1, sampled: true, complete: true }],
      undefined,
    );
  }
  store.writeZoneDaily(
    seededZoneDays(options).map((day) => ({
      day,
      ...seedZoneFigures(day),
      bytes: 1,
      cachedRequests: 0,
      complete: true,
    })),
    [],
  );
}

export interface BreakdownSeed {
  readonly site: string;
  /** The stored breakdown name: `path`, `country`, `browser_path`, `browser_referrer`, ... */
  readonly breakdown: string;
  /** Days from `from` up to, not including, `to`. */
  readonly from: Date;
  readonly to: Date;
  /** Each value and its count on every seeded day. */
  readonly values: readonly { readonly value: string; readonly perDay: number }[];
  /** The count of the stored "other" row on every day; none when absent. */
  readonly otherPerDay?: number;
  readonly sampled?: boolean;
  /** Days written as not complete. */
  readonly incompleteDays?: readonly string[];
}

/** The days (`YYYY-MM-DD`) a breakdown seed writes, in order. */
export function breakdownDays(seed: BreakdownSeed): string[] {
  const days: string[] = [];
  for (let t = seed.from.getTime(); t < seed.to.getTime(); t += DAY_MS)
    days.push(dayIso(new Date(t)));
  return days;
}

/** Fixed counts per value and day, so that a test can sum them: `perDay` times the complete days. */
export function seedBreakdown(store: Store, seed: BreakdownSeed): void {
  const rows = [];
  const days = [];
  for (const day of breakdownDays(seed)) {
    const sampled = seed.sampled === true;
    let total = 0;
    for (const v of seed.values) {
      rows.push({
        site: seed.site,
        day,
        other: false,
        value: v.value,
        requests: v.perDay,
        sampled,
      });
      total += v.perDay;
    }
    if (seed.otherPerDay !== undefined) {
      rows.push({
        site: seed.site,
        day,
        other: true,
        value: "",
        requests: seed.otherPerDay,
        sampled,
      });
      total += seed.otherPerDay;
    }
    days.push({
      site: seed.site,
      day,
      total,
      sampled,
      complete: seed.incompleteDays?.includes(day) !== true,
    });
  }
  store.writeDaily(seed.breakdown, rows, days, undefined);
}

export interface StatusSeed {
  readonly site: string;
  /** Days from `from` up to, not including, `to`. */
  readonly from: Date;
  readonly to: Date;
  /** Days (`YYYY-MM-DD`) left out. */
  readonly missingDays?: readonly string[];
  /** Days written from sampled rows. */
  readonly sampledDays?: readonly string[];
  /** When true, no 5xx status is written at all. */
  readonly no5xx?: boolean;
  /** Rows written on every seeded day beside the codes: counted in the day's total, in no class. */
  readonly extraRows?: readonly {
    readonly value: string;
    readonly requests: number;
    readonly other?: boolean;
  }[];
}

/** The status codes a seed writes, with the class each belongs to. */
export const STATUS_CODES = ["200", "204", "301", "404", "500", "503"] as const;

/** Each code's share of a day, so that a day's total is about what the hourly seed adds up to (3,500). */
const STATUS_WEIGHT: Readonly<Record<string, number>> = {
  "200": 130,
  "204": 10,
  "301": 15,
  "404": 5,
  "500": 0.1,
  "503": 0.1,
};

/**
 * The count of one status code on one day: a pure function, never zero, so a test can recompute
 * it. A day holds about 3,500 requests, nearly all 2xx, and a few server errors (about 0.1%).
 */
export function statusFigure(site: string, day: string, code: string): number {
  const t = Math.floor(Date.parse(day) / DAY_MS);
  const base = 10 + ((t * 7 + siteSalt(site) + Number(code)) % 23);
  return Math.max(1, Math.round(base * (STATUS_WEIGHT[code] ?? 1)));
}

/** The days a status seed writes, in order. */
export function statusDays(seed: StatusSeed): string[] {
  const days: string[] = [];
  for (let t = seed.from.getTime(); t < seed.to.getTime(); t += DAY_MS) {
    const day = dayIso(new Date(t));
    if (seed.missingDays?.includes(day) !== true) days.push(day);
  }
  return days;
}

/** What a page must show for the class (`2` to `5`) over the seeded days in `[from, to)`. */
export function expectedClass(seed: StatusSeed, cls: 2 | 3 | 4 | 5, from: string, to: string) {
  let sum = 0;
  for (const day of statusDays(seed)) {
    if (day < from || day >= to) continue;
    for (const code of STATUS_CODES) {
      if (Number(code[0]) === cls) sum += statusFigure(seed.site, day, code);
    }
  }
  return sum;
}

export function seedStatuses(store: Store, seed: StatusSeed): void {
  const rows = [];
  const days = [];
  for (const day of statusDays(seed)) {
    const sampled = seed.sampledDays?.includes(day) === true;
    let total = 0;
    for (const code of STATUS_CODES) {
      if (seed.no5xx === true && code.startsWith("5")) continue;
      const requests = statusFigure(seed.site, day, code);
      rows.push({ site: seed.site, day, other: false, value: code, requests, sampled });
      total += requests;
    }
    for (const extra of seed.extraRows ?? []) {
      rows.push({
        site: seed.site,
        day,
        other: extra.other === true,
        value: extra.value,
        requests: extra.requests,
        sampled,
      });
      total += extra.requests;
    }
    days.push({ site: seed.site, day, total, sampled, complete: true });
  }
  store.writeDaily("status", rows, days, undefined);
}

export interface RuleSeed {
  readonly site: string;
  /** Days from `from` up to, not including, `to`. */
  readonly from: Date;
  readonly to: Date;
  /** Each rule description, its action and its base count per day. */
  readonly rules: readonly {
    readonly rule: string;
    readonly action?: string;
    readonly perDay: number;
  }[];
  readonly sampledDays?: readonly string[];
  /** Days written as not complete. */
  readonly incompleteDays?: readonly string[];
}

/** The count of one rule on one day: its base count plus a small, day-dependent part. */
export function ruleFigure(perDay: number, day: string): number {
  return perDay + (Math.floor(Date.parse(day) / DAY_MS) % 3);
}

/** What a page must show for a rule (by description, all actions) over the seeded days in `[from, to)`. */
export function expectedRule(seed: RuleSeed, rule: string, from: string, to: string): number {
  let sum = 0;
  for (let t = seed.from.getTime(); t < seed.to.getTime(); t += DAY_MS) {
    const day = dayIso(new Date(t));
    if (day < from || day >= to || seed.incompleteDays?.includes(day) === true) continue;
    for (const r of seed.rules) if (r.rule === rule) sum += ruleFigure(r.perDay, day);
  }
  return sum;
}

export function seedRules(store: Store, seed: RuleSeed): void {
  const rows = [];
  const days = [];
  for (let t = seed.from.getTime(); t < seed.to.getTime(); t += DAY_MS) {
    const day = dayIso(new Date(t));
    const sampled = seed.sampledDays?.includes(day) === true;
    let total = 0;
    for (const r of seed.rules) {
      const requests = ruleFigure(r.perDay, day);
      rows.push({
        site: seed.site,
        day,
        rule: r.rule,
        action: r.action ?? "block",
        requests,
        sampled,
      });
      total += requests;
    }
    days.push({
      site: seed.site,
      day,
      total,
      sampled,
      complete: seed.incompleteDays?.includes(day) !== true,
    });
  }
  store.writeSecurityRules("security_rule", rows, days, undefined);
}

export interface VitalsSeed {
  readonly site: string;
  /** Days from `from` up to, not including, `to`. */
  readonly from: Date;
  readonly to: Date;
  /** Days written as complete with no figures: Cloudflare reported nothing for them. */
  readonly emptyDays?: readonly string[];
  readonly sampledDays?: readonly string[];
  /** Metrics stored as null on every day: Cloudflare did not provide them. */
  readonly nullMetrics?: readonly ("lcp" | "inp" | "cls" | "pageLoad")[];
}

/** The stored 75th percentiles of one site and day, timings in microseconds as stored. Never zero. */
export function vitalsFigure(site: string, day: string) {
  const t = Math.floor(Date.parse(day) / DAY_MS);
  const k = siteSalt(site);
  return {
    lcpUs: 2_000_000 + ((t * 37 + k) % 1000) * 1000,
    inpUs: 150_000 + ((t * 11 + k) % 100) * 1000,
    clsP75: 0.05 + ((t * 7 + k) % 10) / 100,
    pageLoadUs: 1_500_000 + ((t * 13 + k) % 500) * 1000,
  };
}

export function seedVitals(store: Store, seed: VitalsSeed): void {
  const rows = [];
  const days = [];
  for (let t = seed.from.getTime(); t < seed.to.getTime(); t += DAY_MS) {
    const day = dayIso(new Date(t));
    const sampled = seed.sampledDays?.includes(day) === true;
    if (seed.emptyDays?.includes(day) !== true) {
      const f = vitalsFigure(seed.site, day);
      const keep = <T>(metric: "lcp" | "inp" | "cls" | "pageLoad", value: T): T | null =>
        seed.nullMetrics?.includes(metric) === true ? null : value;
      rows.push({
        site: seed.site,
        day,
        lcpP75UsUnconfirmed: keep("lcp", f.lcpUs),
        inpP75UsUnconfirmed: keep("inp", f.inpUs),
        clsP75: keep("cls", f.clsP75),
        pageLoadP75UsUnconfirmed: keep("pageLoad", f.pageLoadUs),
        sampled,
      });
    }
    days.push({ site: seed.site, day, total: 0, sampled, complete: true });
  }
  store.writeBrowserVitals("browser_vitals", rows, days, undefined);
}

export interface WatchedSeed {
  readonly site: string;
  /** The stored pattern: the path as configured, with a trailing `*` for a prefix. */
  readonly pattern: string;
  /** Days from `from` up to, not including, `to`. */
  readonly from: Date;
  readonly to: Date;
  /** Days (`YYYY-MM-DD`) left out. */
  readonly missingDays?: readonly string[];
  /** Days written from sampled rows. */
  readonly sampledDays?: readonly string[];
  /** Days written as not complete. */
  readonly incompleteDays?: readonly string[];
}

/** One status class (`2` to `5`) of a watched path on one day: a pure function of its inputs. */
export function watchedFigure(pattern: string, day: string, cls: 2 | 3 | 4 | 5): number {
  const index = Math.floor(Date.parse(day) / DAY_MS);
  // Every sixth day has no request at all: a stored zero, not a gap.
  if (index % 6 === 0) return 0;
  return (((index + pattern.length + cls) % 5) + 1) * cls;
}

/** What a page must show for a watched path over the seeded complete days in `[from, to)`. */
export function expectedWatched(seed: WatchedSeed, from: string, to: string) {
  const sums = { succeeded: 0, failed: 0, days: 0 };
  for (let t = seed.from.getTime(); t < seed.to.getTime(); t += DAY_MS) {
    const day = dayIso(new Date(t));
    if (day < from || day >= to) continue;
    if (seed.missingDays?.includes(day) === true || seed.incompleteDays?.includes(day) === true)
      continue;
    sums.days++;
    sums.succeeded += watchedFigure(seed.pattern, day, 2) + watchedFigure(seed.pattern, day, 3);
    sums.failed += watchedFigure(seed.pattern, day, 4) + watchedFigure(seed.pattern, day, 5);
  }
  return sums;
}

export function seedWatched(store: Store, seed: WatchedSeed): void {
  const rows = [];
  const replace = [];
  for (let t = seed.from.getTime(); t < seed.to.getTime(); t += DAY_MS) {
    const day = dayIso(new Date(t));
    if (seed.missingDays?.includes(day) === true) continue;
    rows.push({
      site: seed.site,
      pattern: seed.pattern,
      day,
      s2xx: watchedFigure(seed.pattern, day, 2),
      s3xx: watchedFigure(seed.pattern, day, 3),
      s4xx: watchedFigure(seed.pattern, day, 4),
      s5xx: watchedFigure(seed.pattern, day, 5),
      sampled: seed.sampledDays?.includes(day) === true,
      complete: seed.incompleteDays?.includes(day) !== true,
    });
    replace.push({ site: seed.site, pattern: seed.pattern, day });
  }
  store.writeWatchedPaths(rows, { days: replace });
}
