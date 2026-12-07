import { Database } from "bun:sqlite";
import { closeSync, existsSync, mkdirSync, openSync, readSync } from "node:fs";
import { join } from "node:path";

/** One site and one completed UTC hour (R3). `hour` is an ISO time with whole seconds, in UTC. */
export interface HourlyRow {
  readonly site: string;
  readonly hour: string;
  readonly requests: number;
  readonly pageViews: number;
  readonly visits: number;
  readonly bytes: number;
  readonly cachedRequests: number;
}

/** One kept value of a breakdown for one site and day (R4, R5). The "other" row has `value` "". */
export interface DailyRow {
  readonly site: string;
  /** A UTC day, `YYYY-MM-DD`. */
  readonly day: string;
  readonly other: boolean;
  readonly value: string;
  readonly requests: number;
  readonly sampled: boolean;
}

/** Marks that a breakdown was fetched for a site and day, even when it held no traffic. */
export interface DailyDay {
  readonly site: string;
  readonly day: string;
  readonly total: number;
  readonly sampled: boolean;
  /** False when the fetched window stopped before the end of the day; the day is fetched again. */
  readonly complete: boolean;
}

/** The sites and days whose stored rows are replaced (R12) by the ones written with them. */
export interface DailyReplacement {
  readonly days: readonly { readonly site: string; readonly day: string }[];
}

export type StoredDailyRow = DailyRow & { readonly breakdown: string };
export type StoredDailyDay = DailyDay & { readonly breakdown: string };

/** Requests a security rule acted on for one site and day (R7), by the action it took. */
export interface SecurityRuleRow {
  readonly site: string;
  readonly day: string;
  /** The rule's description as Cloudflare groups it, cut to length: never an expression. */
  readonly rule: string;
  readonly action: string;
  readonly requests: number;
  readonly sampled: boolean;
}

/** Browser-measured page views and visits for one site and day (R8). */
export interface BrowserTotalsRow {
  readonly site: string;
  readonly day: string;
  readonly pageViews: number;
  readonly visits: number;
  readonly sampled: boolean;
}

/**
 * The 75th percentiles of one site and day (R8). A value is null when Cloudflare did not offer it
 * (R13) or reported nothing for the day. The timings are stored exactly as Cloudflare returns
 * them. Their unit is not documented and looks like microseconds, so the names say "unconfirmed";
 * nothing here converts them. CLS has no unit.
 */
export interface BrowserVitalsRow {
  readonly site: string;
  readonly day: string;
  readonly lcpP75UsUnconfirmed: number | null;
  readonly inpP75UsUnconfirmed: number | null;
  readonly clsP75: number | null;
  readonly pageLoadP75UsUnconfirmed: number | null;
  readonly sampled: boolean;
}

/**
 * Requests for one watched path and one UTC day (R9), by status class. `pattern` is the path as
 * configured, with a trailing `*` for a prefix; the label stays in the configuration.
 */
export interface WatchedDayRow {
  readonly site: string;
  readonly pattern: string;
  readonly day: string;
  readonly s2xx: number;
  readonly s3xx: number;
  readonly s4xx: number;
  readonly s5xx: number;
  readonly sampled: boolean;
  /** False when the fetched window stopped before the end of the day; the day is fetched again. */
  readonly complete: boolean;
}

/** The watched paths and days whose stored rows are replaced (R12) by the ones written with them. */
export interface WatchedReplacement {
  readonly days: readonly {
    readonly site: string;
    readonly pattern: string;
    readonly day: string;
  }[];
}

/** The whole zone's totals for one UTC day (R10); a series of its own, never mixed with per-site rows. */
export interface ZoneDailyRow {
  readonly day: string;
  readonly requests: number;
  readonly pageViews: number;
  readonly bytes: number;
  readonly cachedRequests: number;
  readonly uniques: number;
  /** False for the current day, which is fetched again. */
  readonly complete: boolean;
}

/** One dataset in one run (R17). `reason` is null when the run skipped nothing. */
export interface RunLogEntry {
  readonly dataset: string;
  readonly startedAt: string;
  readonly endedAt: string;
  readonly outcome: "ok" | "failed";
  readonly reason: string | null;
}

export interface HourlyReplacement {
  readonly from: Date;
  readonly to: Date;
  readonly sites: readonly string[];
}

export interface Store {
  /** Keys (see `hourKey`) of the stored hours from `from` up to, not including, `to`. */
  existingHourly(from: Date, to: Date): Set<string>;
  /**
   * Writes all rows in one transaction (R16). With `replace`, the stored rows of those sites in
   * that period are replaced first (R12).
   */
  writeHourly(rows: readonly HourlyRow[], replace: HourlyReplacement | undefined): void;
  /** Keys (see `dayKey`) of the days of a breakdown fetched whole from `from` up to, not including, `to`. */
  existingDays(breakdown: string, from: Date, to: Date): Set<string>;
  /**
   * Writes the rows and day markers of one breakdown in one transaction (R16). With `replace`, the
   * stored ones of those sites and days are replaced first (R12).
   */
  writeDaily(
    breakdown: string,
    rows: readonly DailyRow[],
    days: readonly DailyDay[],
    replace: DailyReplacement | undefined,
  ): void;
  /**
   * Writes the security rule counts and the day markers (kept in `daily_days` under `breakdown`)
   * in one transaction (R16). The stored ones of the replaced sites and days go first (R12).
   */
  writeSecurityRules(
    breakdown: string,
    rows: readonly SecurityRuleRow[],
    days: readonly DailyDay[],
    replace: DailyReplacement | undefined,
  ): void;
  /** Writes the browser totals and their day markers (under `breakdown`) in one transaction (R16). */
  writeBrowserTotals(
    breakdown: string,
    rows: readonly BrowserTotalsRow[],
    days: readonly DailyDay[],
    replace: DailyReplacement | undefined,
  ): void;
  /** Writes the browser vitals and their day markers (under `breakdown`) in one transaction (R16). */
  writeBrowserVitals(
    breakdown: string,
    rows: readonly BrowserVitalsRow[],
    days: readonly DailyDay[],
    replace: DailyReplacement | undefined,
  ): void;
  /** Keys (see `watchedKey` and `dayKey`) of the watched path days fetched whole in the period. */
  existingWatchedDays(from: Date, to: Date): Set<string>;
  /** Writes the counts of watched paths in one transaction (R16); the replaced days go first (R12). */
  writeWatchedPaths(rows: readonly WatchedDayRow[], replace: WatchedReplacement): void;
  /** The days (YYYY-MM-DD) of the zone series stored as whole, from `from` up to, not including, `to`. */
  existingZoneDays(from: Date, to: Date): Set<string>;
  /** Writes the zone series in one transaction (R16); the days in `replace` are replaced first (R12). */
  writeZoneDaily(rows: readonly ZoneDailyRow[], replace: readonly string[]): void;
  logRun(entry: RunLogEntry): void;
  /** Logs many runs in one transaction, for a history written at once. */
  logRuns(entries: readonly RunLogEntry[]): void;
  readZoneDaily(): ZoneDailyRow[];
  readWatchedPaths(): WatchedDayRow[];
  readBrowserTotals(): BrowserTotalsRow[];
  readBrowserVitals(): BrowserVitalsRow[];
  readSecurityRules(): SecurityRuleRow[];
  readHourly(): HourlyRow[];
  readDaily(): { rows: StoredDailyRow[]; days: StoredDailyDay[] };
  readRunLog(): RunLogEntry[];
  close(): void;
}

export class SchemaTooNewError extends Error {
  constructor() {
    super("the data store was written by a newer version of this program");
    this.name = "SchemaTooNewError";
  }
}

/** Applied in order; each one stamps `user_version` with its own number. */
export const MIGRATIONS: readonly string[] = [
  `CREATE TABLE hourly_totals (
     site TEXT NOT NULL,
     hour TEXT NOT NULL,
     requests INTEGER NOT NULL,
     page_views INTEGER NOT NULL,
     visits INTEGER NOT NULL,
     bytes INTEGER NOT NULL,
     cached_requests INTEGER NOT NULL,
     PRIMARY KEY (site, hour)
   ) WITHOUT ROWID;
   CREATE TABLE run_log (
     id INTEGER PRIMARY KEY AUTOINCREMENT,
     dataset TEXT NOT NULL,
     started_at TEXT NOT NULL,
     ended_at TEXT NOT NULL,
     outcome TEXT NOT NULL,
     reason TEXT
   );
   PRAGMA user_version = 1;`,
  `CREATE TABLE daily_breakdowns (
     site TEXT NOT NULL,
     day TEXT NOT NULL,
     breakdown TEXT NOT NULL,
     other INTEGER NOT NULL,
     value TEXT NOT NULL,
     requests INTEGER NOT NULL,
     sampled INTEGER NOT NULL,
     PRIMARY KEY (site, day, breakdown, other, value)
   ) WITHOUT ROWID;
   CREATE TABLE daily_days (
     site TEXT NOT NULL,
     day TEXT NOT NULL,
     breakdown TEXT NOT NULL,
     total INTEGER NOT NULL,
     sampled INTEGER NOT NULL,
     complete INTEGER NOT NULL,
     PRIMARY KEY (site, day, breakdown)
   ) WITHOUT ROWID;
   PRAGMA user_version = 2;`,
  `CREATE TABLE security_rules (
     site TEXT NOT NULL,
     day TEXT NOT NULL,
     action TEXT NOT NULL,
     rule TEXT NOT NULL,
     requests INTEGER NOT NULL,
     sampled INTEGER NOT NULL,
     PRIMARY KEY (site, day, action, rule)
   ) WITHOUT ROWID;
   PRAGMA user_version = 3;`,
  `CREATE TABLE browser_totals (
     site TEXT NOT NULL,
     day TEXT NOT NULL,
     page_views INTEGER NOT NULL,
     visits INTEGER NOT NULL,
     sampled INTEGER NOT NULL,
     PRIMARY KEY (site, day)
   ) WITHOUT ROWID;
   CREATE TABLE browser_vitals (
     site TEXT NOT NULL,
     day TEXT NOT NULL,
     lcp_p75_us_unconfirmed REAL,
     inp_p75_us_unconfirmed REAL,
     cls_p75 REAL,
     page_load_p75_us_unconfirmed REAL,
     sampled INTEGER NOT NULL,
     PRIMARY KEY (site, day)
   ) WITHOUT ROWID;
   PRAGMA user_version = 4;`,
  // One row per watched path and day, also for a day without requests; `complete` is the marker.
  `CREATE TABLE watched_counts (
     site TEXT NOT NULL,
     pattern TEXT NOT NULL,
     day TEXT NOT NULL,
     s2xx INTEGER NOT NULL,
     s3xx INTEGER NOT NULL,
     s4xx INTEGER NOT NULL,
     s5xx INTEGER NOT NULL,
     sampled INTEGER NOT NULL,
     complete INTEGER NOT NULL,
     PRIMARY KEY (site, pattern, day)
   ) WITHOUT ROWID;
   PRAGMA user_version = 5;`,
  // The whole zone's daily totals (R10), apart from every per-site table.
  `CREATE TABLE zone_daily (
     day TEXT NOT NULL PRIMARY KEY,
     requests INTEGER NOT NULL,
     page_views INTEGER NOT NULL,
     bytes INTEGER NOT NULL,
     cached_requests INTEGER NOT NULL,
     uniques INTEGER NOT NULL,
     complete INTEGER NOT NULL
   ) WITHOUT ROWID;
   PRAGMA user_version = 6;`,
  // Read paths of the status page: the latest run of a dataset by outcome, and a breakdown's days.
  `CREATE INDEX run_log_dataset_outcome ON run_log (dataset, outcome, id);
   CREATE INDEX daily_days_breakdown ON daily_days (breakdown, site, day);
   PRAGMA user_version = 7;`,
  // A breakdown's rows over a range of days, read from the index alone: no table lookups.
  `CREATE INDEX daily_breakdowns_read ON daily_breakdowns (site, breakdown, day, value, other, requests);
   PRAGMA user_version = 8;`,
  // The same rows ordered by value: a long range sums each value as the index is read.
  `CREATE INDEX daily_breakdowns_by_value ON daily_breakdowns (site, breakdown, value, day, other, requests);
   PRAGMA user_version = 9;`,
];

export const STORE_FILE = "vigia.sqlite";

export function hourIso(date: Date): string {
  return date.toISOString().replace(".000Z", "Z");
}

export function hourKey(site: string, hour: string): string {
  return `${site}|${hour}`;
}

export function dayIso(date: Date): string {
  return date.toISOString().slice(0, 10);
}

export function dayKey(site: string, day: string): string {
  return `${site}|${day}`;
}

/** The key of a watched path, to use as the site of `dayKey`: a host name never holds a NUL. */
export function watchedKey(site: string, pattern: string): string {
  return `${site}\u0000${pattern}`;
}

function schemaVersion(db: Database): number {
  const row = db.query("PRAGMA user_version").get() as { user_version: number } | null;
  return row?.user_version ?? 0;
}

const MAGIC = `SQLite format 3${String.fromCharCode(0)}`;
const HEADER_SIZE = 100;
const VERSION_OFFSET = 60;

export class StoreFormatError extends Error {
  constructor() {
    super("the data store file is not a SQLite database");
    this.name = "StoreFormatError";
  }
}

/**
 * Reads the version from the file header, without opening SQLite, so that nothing can be written
 * (not even a journal file) when the file is newer than this program (R22).
 */
function refuseNewerSchema(path: string, known: number): void {
  if (!existsSync(path)) return;
  const header = Buffer.alloc(HEADER_SIZE);
  const fd = openSync(path, "r");
  let read: number;
  try {
    read = readSync(fd, header, 0, HEADER_SIZE, 0);
  } finally {
    closeSync(fd);
  }
  if (read < HEADER_SIZE || header.toString("latin1", 0, MAGIC.length) !== MAGIC) {
    throw new StoreFormatError();
  }
  if (header.readUInt32BE(VERSION_OFFSET) > known) throw new SchemaTooNewError();
}

/**
 * The replacement of R12 and the only place rows are removed (R21): the rows of the given sites
 * in the period go, and the caller writes their new version inside the same transaction.
 */
function replaceHourlyPeriod(db: Database, replace: HourlyReplacement): void {
  for (const site of replace.sites) {
    db.run("DELETE FROM hourly_totals WHERE site = ? AND hour >= ? AND hour < ?", [
      site,
      hourIso(replace.from),
      hourIso(replace.to),
    ]);
  }
}

/** The replacement of R12 for one breakdown; with `replaceHourlyPeriod`, the only DELETEs (R21). */
function replaceDailyPeriod(db: Database, breakdown: string, replace: DailyReplacement): void {
  for (const { site, day } of replace.days) {
    const args = [breakdown, site, day];
    db.run("DELETE FROM daily_breakdowns WHERE breakdown = ? AND site = ? AND day = ?", args);
    db.run("DELETE FROM daily_days WHERE breakdown = ? AND site = ? AND day = ?", args);
  }
}

/** The replacement of R12 for the security rule counts; a DELETE like the two above (R21). */
function replaceSecurityPeriod(db: Database, breakdown: string, replace: DailyReplacement): void {
  for (const { site, day } of replace.days) {
    db.run("DELETE FROM security_rules WHERE site = ? AND day = ?", [site, day]);
    db.run("DELETE FROM daily_days WHERE breakdown = ? AND site = ? AND day = ?", [
      breakdown,
      site,
      day,
    ]);
  }
}

/** The replacement of R12 for the watched path counts; a DELETE like the ones above (R21). */
function replaceWatchedPeriod(db: Database, replace: WatchedReplacement): void {
  for (const { site, pattern, day } of replace.days) {
    db.run("DELETE FROM watched_counts WHERE site = ? AND pattern = ? AND day = ?", [
      site,
      pattern,
      day,
    ]);
  }
}

/** The replacement of R12 for the zone series; a DELETE like the ones above (R21). */
function replaceZoneDailyPeriod(db: Database, days: readonly string[]): void {
  for (const day of days) {
    db.run("DELETE FROM zone_daily WHERE day = ?", [day]);
  }
}

/** The replacement of R12 for the browser totals; a DELETE like the ones above (R21). */
function replaceBrowserTotalsPeriod(
  db: Database,
  breakdown: string,
  replace: DailyReplacement,
): void {
  for (const { site, day } of replace.days) {
    db.run("DELETE FROM browser_totals WHERE site = ? AND day = ?", [site, day]);
    db.run("DELETE FROM daily_days WHERE breakdown = ? AND site = ? AND day = ?", [
      breakdown,
      site,
      day,
    ]);
  }
}

/** The replacement of R12 for the browser vitals; a DELETE like the ones above (R21). */
function replaceBrowserVitalsPeriod(
  db: Database,
  breakdown: string,
  replace: DailyReplacement,
): void {
  for (const { site, day } of replace.days) {
    db.run("DELETE FROM browser_vitals WHERE site = ? AND day = ?", [site, day]);
    db.run("DELETE FROM daily_days WHERE breakdown = ? AND site = ? AND day = ?", [
      breakdown,
      site,
      day,
    ]);
  }
}

interface RawHourly {
  site: string;
  hour: string;
  requests: number;
  page_views: number;
  visits: number;
  bytes: number;
  cached_requests: number;
}

interface RawRunLog {
  dataset: string;
  started_at: string;
  ended_at: string;
  outcome: "ok" | "failed";
  reason: string | null;
}

export function openStore(dataDir: string, migrations: readonly string[] = MIGRATIONS): Store {
  const path = join(dataDir, STORE_FILE);
  refuseNewerSchema(path, migrations.length);
  mkdirSync(dataDir, { recursive: true });
  const db = new Database(path, { create: true });
  try {
    // A reader (a backup, the dashboard) may hold a shared lock; wait for it instead of failing.
    db.exec("PRAGMA busy_timeout = 15000");
    for (let version = schemaVersion(db); version < migrations.length; version++) {
      const sql = migrations[version];
      if (sql === undefined) break;
      db.transaction(() => {
        db.exec(sql);
      })();
    }
  } catch (error) {
    db.close();
    throw error;
  }

  const write = db.transaction((rows: readonly HourlyRow[], replace?: HourlyReplacement) => {
    if (replace !== undefined) replaceHourlyPeriod(db, replace);
    // Inside the replaced period the rows are new; anywhere else a stored row is never changed.
    const insertNew = db.prepare(
      `INSERT INTO hourly_totals
         (site, hour, requests, page_views, visits, bytes, cached_requests)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    );
    const insertMissing = db.prepare(
      `INSERT OR IGNORE INTO hourly_totals
         (site, hour, requests, page_views, visits, bytes, cached_requests)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    );
    try {
      const from = replace === undefined ? "" : hourIso(replace.from);
      const to = replace === undefined ? "" : hourIso(replace.to);
      for (const r of rows) {
        const replaced = replace?.sites.includes(r.site) === true && r.hour >= from && r.hour < to;
        (replaced ? insertNew : insertMissing).run(
          r.site,
          r.hour,
          r.requests,
          r.pageViews,
          r.visits,
          r.bytes,
          r.cachedRequests,
        );
      }
    } finally {
      insertNew.finalize();
      insertMissing.finalize();
    }
  });

  const writeDays = db.transaction(
    (
      breakdown: string,
      rows: readonly DailyRow[],
      days: readonly DailyDay[],
      replace?: DailyReplacement,
    ) => {
      if (replace !== undefined) replaceDailyPeriod(db, breakdown, replace);
      const replaced = new Set(replace?.days.map((d) => dayKey(d.site, d.day)));
      // Inside the replaced period the rows are new; anywhere else a stored row is never changed.
      const inPeriod = (site: string, day: string) => replaced.has(dayKey(site, day));
      const insertRow = db.prepare(
        `INSERT INTO daily_breakdowns (site, day, breakdown, other, value, requests, sampled)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      );
      const ignoreRow = db.prepare(
        `INSERT OR IGNORE INTO daily_breakdowns
           (site, day, breakdown, other, value, requests, sampled)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      );
      const insertDay = db.prepare(
        "INSERT INTO daily_days (site, day, breakdown, total, sampled, complete) VALUES (?, ?, ?, ?, ?, ?)",
      );
      const ignoreDay = db.prepare(
        "INSERT OR IGNORE INTO daily_days (site, day, breakdown, total, sampled, complete) VALUES (?, ?, ?, ?, ?, ?)",
      );
      try {
        for (const r of rows) {
          (inPeriod(r.site, r.day) ? insertRow : ignoreRow).run(
            r.site,
            r.day,
            breakdown,
            r.other ? 1 : 0,
            r.value,
            r.requests,
            r.sampled ? 1 : 0,
          );
        }
        for (const d of days) {
          (inPeriod(d.site, d.day) ? insertDay : ignoreDay).run(
            d.site,
            d.day,
            breakdown,
            d.total,
            d.sampled ? 1 : 0,
            d.complete ? 1 : 0,
          );
        }
      } finally {
        insertRow.finalize();
        ignoreRow.finalize();
        insertDay.finalize();
        ignoreDay.finalize();
      }
    },
  );

  const writeRules = db.transaction(
    (
      breakdown: string,
      rows: readonly SecurityRuleRow[],
      days: readonly DailyDay[],
      replace?: DailyReplacement,
    ) => {
      if (replace !== undefined) replaceSecurityPeriod(db, breakdown, replace);
      const replaced = new Set(replace?.days.map((d) => dayKey(d.site, d.day)));
      const inPeriod = (site: string, day: string) => replaced.has(dayKey(site, day));
      const insertRule = db.prepare(
        `INSERT INTO security_rules (site, day, action, rule, requests, sampled)
         VALUES (?, ?, ?, ?, ?, ?)`,
      );
      const ignoreRule = db.prepare(
        `INSERT OR IGNORE INTO security_rules (site, day, action, rule, requests, sampled)
         VALUES (?, ?, ?, ?, ?, ?)`,
      );
      const insertDay = db.prepare(
        "INSERT INTO daily_days (site, day, breakdown, total, sampled, complete) VALUES (?, ?, ?, ?, ?, ?)",
      );
      const ignoreDay = db.prepare(
        "INSERT OR IGNORE INTO daily_days (site, day, breakdown, total, sampled, complete) VALUES (?, ?, ?, ?, ?, ?)",
      );
      try {
        for (const r of rows) {
          (inPeriod(r.site, r.day) ? insertRule : ignoreRule).run(
            r.site,
            r.day,
            r.action,
            r.rule,
            r.requests,
            r.sampled ? 1 : 0,
          );
        }
        for (const d of days) {
          (inPeriod(d.site, d.day) ? insertDay : ignoreDay).run(
            d.site,
            d.day,
            breakdown,
            d.total,
            d.sampled ? 1 : 0,
            d.complete ? 1 : 0,
          );
        }
      } finally {
        insertRule.finalize();
        ignoreRule.finalize();
        insertDay.finalize();
        ignoreDay.finalize();
      }
    },
  );

  const writeTotals = db.transaction(
    (
      breakdown: string,
      rows: readonly BrowserTotalsRow[],
      days: readonly DailyDay[],
      replace?: DailyReplacement,
    ) => {
      if (replace !== undefined) replaceBrowserTotalsPeriod(db, breakdown, replace);
      const replaced = new Set(replace?.days.map((d) => dayKey(d.site, d.day)));
      const inPeriod = (site: string, day: string) => replaced.has(dayKey(site, day));
      const insertRow = db.prepare(
        "INSERT INTO browser_totals (site, day, page_views, visits, sampled) VALUES (?, ?, ?, ?, ?)",
      );
      const ignoreRow = db.prepare(
        "INSERT OR IGNORE INTO browser_totals (site, day, page_views, visits, sampled) VALUES (?, ?, ?, ?, ?)",
      );
      const insertDay = db.prepare(
        "INSERT INTO daily_days (site, day, breakdown, total, sampled, complete) VALUES (?, ?, ?, ?, ?, ?)",
      );
      const ignoreDay = db.prepare(
        "INSERT OR IGNORE INTO daily_days (site, day, breakdown, total, sampled, complete) VALUES (?, ?, ?, ?, ?, ?)",
      );
      try {
        for (const r of rows) {
          (inPeriod(r.site, r.day) ? insertRow : ignoreRow).run(
            r.site,
            r.day,
            r.pageViews,
            r.visits,
            r.sampled ? 1 : 0,
          );
        }
        for (const d of days) {
          (inPeriod(d.site, d.day) ? insertDay : ignoreDay).run(
            d.site,
            d.day,
            breakdown,
            d.total,
            d.sampled ? 1 : 0,
            d.complete ? 1 : 0,
          );
        }
      } finally {
        insertRow.finalize();
        ignoreRow.finalize();
        insertDay.finalize();
        ignoreDay.finalize();
      }
    },
  );

  const writeVitals = db.transaction(
    (
      breakdown: string,
      rows: readonly BrowserVitalsRow[],
      days: readonly DailyDay[],
      replace?: DailyReplacement,
    ) => {
      if (replace !== undefined) replaceBrowserVitalsPeriod(db, breakdown, replace);
      const replaced = new Set(replace?.days.map((d) => dayKey(d.site, d.day)));
      const inPeriod = (site: string, day: string) => replaced.has(dayKey(site, day));
      const insertRow = db.prepare(
        `INSERT INTO browser_vitals
           (site, day, lcp_p75_us_unconfirmed, inp_p75_us_unconfirmed, cls_p75,
            page_load_p75_us_unconfirmed, sampled)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      );
      const ignoreRow = db.prepare(
        `INSERT OR IGNORE INTO browser_vitals
           (site, day, lcp_p75_us_unconfirmed, inp_p75_us_unconfirmed, cls_p75,
            page_load_p75_us_unconfirmed, sampled)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      );
      const insertDay = db.prepare(
        "INSERT INTO daily_days (site, day, breakdown, total, sampled, complete) VALUES (?, ?, ?, ?, ?, ?)",
      );
      const ignoreDay = db.prepare(
        "INSERT OR IGNORE INTO daily_days (site, day, breakdown, total, sampled, complete) VALUES (?, ?, ?, ?, ?, ?)",
      );
      try {
        for (const r of rows) {
          (inPeriod(r.site, r.day) ? insertRow : ignoreRow).run(
            r.site,
            r.day,
            r.lcpP75UsUnconfirmed,
            r.inpP75UsUnconfirmed,
            r.clsP75,
            r.pageLoadP75UsUnconfirmed,
            r.sampled ? 1 : 0,
          );
        }
        for (const d of days) {
          (inPeriod(d.site, d.day) ? insertDay : ignoreDay).run(
            d.site,
            d.day,
            breakdown,
            d.total,
            d.sampled ? 1 : 0,
            d.complete ? 1 : 0,
          );
        }
      } finally {
        insertRow.finalize();
        ignoreRow.finalize();
        insertDay.finalize();
        ignoreDay.finalize();
      }
    },
  );

  const writeWatched = db.transaction(
    (rows: readonly WatchedDayRow[], replace: WatchedReplacement) => {
      replaceWatchedPeriod(db, replace);
      const replaced = new Set(
        replace.days.map((d) => dayKey(watchedKey(d.site, d.pattern), d.day)),
      );
      const insertRow = db.prepare(
        `INSERT INTO watched_counts (site, pattern, day, s2xx, s3xx, s4xx, s5xx, sampled, complete)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      );
      const ignoreRow = db.prepare(
        `INSERT OR IGNORE INTO watched_counts
           (site, pattern, day, s2xx, s3xx, s4xx, s5xx, sampled, complete)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      );
      try {
        for (const r of rows) {
          // Inside the replaced period the rows are new; anywhere else a stored row is never changed.
          const inPeriod = replaced.has(dayKey(watchedKey(r.site, r.pattern), r.day));
          (inPeriod ? insertRow : ignoreRow).run(
            r.site,
            r.pattern,
            r.day,
            r.s2xx,
            r.s3xx,
            r.s4xx,
            r.s5xx,
            r.sampled ? 1 : 0,
            r.complete ? 1 : 0,
          );
        }
      } finally {
        insertRow.finalize();
        ignoreRow.finalize();
      }
    },
  );

  const logMany = db.transaction((entries: readonly RunLogEntry[]) => {
    // db.run leaves no statement open, so the file is free as soon as the store closes.
    for (const e of entries)
      db.run(
        "INSERT INTO run_log (dataset, started_at, ended_at, outcome, reason) VALUES (?, ?, ?, ?, ?)",
        [e.dataset, e.startedAt, e.endedAt, e.outcome, e.reason],
      );
  });
  const writeZone = db.transaction((rows: readonly ZoneDailyRow[], replace: readonly string[]) => {
    replaceZoneDailyPeriod(db, replace);
    const replaced = new Set(replace);
    const insertRow = db.prepare(
      `INSERT INTO zone_daily (day, requests, page_views, bytes, cached_requests, uniques, complete)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    );
    const ignoreRow = db.prepare(
      `INSERT OR IGNORE INTO zone_daily
         (day, requests, page_views, bytes, cached_requests, uniques, complete)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    );
    try {
      for (const r of rows) {
        // Inside the replaced days the rows are new; anywhere else a stored row is never changed.
        (replaced.has(r.day) ? insertRow : ignoreRow).run(
          r.day,
          r.requests,
          r.pageViews,
          r.bytes,
          r.cachedRequests,
          r.uniques,
          r.complete ? 1 : 0,
        );
      }
    } finally {
      insertRow.finalize();
      ignoreRow.finalize();
    }
  });

  return {
    writeZoneDaily(rows, replace) {
      writeZone(rows, replace);
    },
    existingZoneDays(from, to) {
      const rows = db
        .query("SELECT day FROM zone_daily WHERE complete = 1 AND day >= ? AND day < ?")
        .all(dayIso(from), dayIso(to)) as { day: string }[];
      return new Set(rows.map((r) => r.day));
    },
    readZoneDaily() {
      const rows = db
        .query(
          `SELECT day, requests, page_views AS pageViews, bytes, cached_requests AS cachedRequests,
                  uniques, complete
           FROM zone_daily ORDER BY day`,
        )
        .all() as (Omit<ZoneDailyRow, "complete"> & { complete: number })[];
      return rows.map((r) => ({ ...r, complete: r.complete === 1 }));
    },
    writeWatchedPaths(rows, replace) {
      writeWatched(rows, replace);
    },
    existingWatchedDays(from, to) {
      const rows = db
        .query(
          "SELECT site, pattern, day FROM watched_counts WHERE complete = 1 AND day >= ? AND day < ?",
        )
        .all(dayIso(from), dayIso(to)) as { site: string; pattern: string; day: string }[];
      return new Set(rows.map((r) => dayKey(watchedKey(r.site, r.pattern), r.day)));
    },
    readWatchedPaths() {
      const rows = db
        .query(
          `SELECT site, pattern, day, s2xx, s3xx, s4xx, s5xx, sampled, complete
           FROM watched_counts ORDER BY site, pattern, day`,
        )
        .all() as (Omit<WatchedDayRow, "sampled" | "complete"> & {
        sampled: number;
        complete: number;
      })[];
      return rows.map((r) => ({ ...r, sampled: r.sampled === 1, complete: r.complete === 1 }));
    },
    writeBrowserTotals(breakdown, rows, days, replace) {
      writeTotals(breakdown, rows, days, replace);
    },
    writeBrowserVitals(breakdown, rows, days, replace) {
      writeVitals(breakdown, rows, days, replace);
    },
    readBrowserTotals() {
      const rows = db
        .query(
          `SELECT site, day, page_views AS pageViews, visits, sampled
           FROM browser_totals ORDER BY site, day`,
        )
        .all() as (Omit<BrowserTotalsRow, "sampled"> & { sampled: number })[];
      return rows.map((r) => ({ ...r, sampled: r.sampled === 1 }));
    },
    readBrowserVitals() {
      const rows = db
        .query(
          `SELECT site, day,
                  lcp_p75_us_unconfirmed AS lcpP75UsUnconfirmed,
                  inp_p75_us_unconfirmed AS inpP75UsUnconfirmed,
                  cls_p75 AS clsP75,
                  page_load_p75_us_unconfirmed AS pageLoadP75UsUnconfirmed,
                  sampled
           FROM browser_vitals ORDER BY site, day`,
        )
        .all() as (Omit<BrowserVitalsRow, "sampled"> & { sampled: number })[];
      return rows.map((r) => ({ ...r, sampled: r.sampled === 1 }));
    },
    writeSecurityRules(breakdown, rows, days, replace) {
      writeRules(breakdown, rows, days, replace);
    },
    readSecurityRules() {
      const rows = db
        .query(
          `SELECT site, day, action, rule, requests, sampled
           FROM security_rules ORDER BY site, day, action, rule`,
        )
        .all() as (Omit<SecurityRuleRow, "sampled"> & { sampled: number })[];
      return rows.map((r) => ({ ...r, sampled: r.sampled === 1 }));
    },
    existingDays(breakdown, from, to) {
      const rows = db
        .query(
          "SELECT site, day FROM daily_days WHERE breakdown = ? AND complete = 1 AND day >= ? AND day < ?",
        )
        .all(breakdown, dayIso(from), dayIso(to)) as { site: string; day: string }[];
      return new Set(rows.map((r) => dayKey(r.site, r.day)));
    },
    writeDaily(breakdown, rows, days, replace) {
      writeDays(breakdown, rows, days, replace);
    },
    readDaily() {
      const rows = db
        .query(
          `SELECT site, day, breakdown, other, value, requests, sampled
           FROM daily_breakdowns ORDER BY breakdown, site, day, other, value`,
        )
        .all() as (Omit<StoredDailyRow, "other" | "sampled"> & {
        other: number;
        sampled: number;
      })[];
      const days = db
        .query(
          `SELECT site, day, breakdown, total, sampled, complete
           FROM daily_days ORDER BY breakdown, site, day`,
        )
        .all() as (Omit<StoredDailyDay, "sampled" | "complete"> & {
        sampled: number;
        complete: number;
      })[];
      return {
        rows: rows.map((r) => ({ ...r, other: r.other === 1, sampled: r.sampled === 1 })),
        days: days.map((d) => ({ ...d, sampled: d.sampled === 1, complete: d.complete === 1 })),
      };
    },
    existingHourly(from, to) {
      const rows = db
        .query("SELECT site, hour FROM hourly_totals WHERE hour >= ? AND hour < ?")
        .all(hourIso(from), hourIso(to)) as { site: string; hour: string }[];
      return new Set(rows.map((r) => hourKey(r.site, r.hour)));
    },
    writeHourly(rows, replace) {
      write(rows, replace);
    },
    logRun(entry) {
      db.run(
        "INSERT INTO run_log (dataset, started_at, ended_at, outcome, reason) VALUES (?, ?, ?, ?, ?)",
        [entry.dataset, entry.startedAt, entry.endedAt, entry.outcome, entry.reason],
      );
    },
    logRuns(entries) {
      logMany(entries);
    },
    readHourly() {
      const rows = db
        .query(
          `SELECT site, hour, requests, page_views, visits, bytes, cached_requests
           FROM hourly_totals ORDER BY site, hour`,
        )
        .all() as RawHourly[];
      return rows.map((r) => ({
        site: r.site,
        hour: r.hour,
        requests: r.requests,
        pageViews: r.page_views,
        visits: r.visits,
        bytes: r.bytes,
        cachedRequests: r.cached_requests,
      }));
    },
    readRunLog() {
      const rows = db
        .query("SELECT dataset, started_at, ended_at, outcome, reason FROM run_log ORDER BY id")
        .all() as RawRunLog[];
      return rows.map((r) => ({
        dataset: r.dataset,
        startedAt: r.started_at,
        endedAt: r.ended_at,
        outcome: r.outcome,
        reason: r.reason,
      }));
    },
    close() {
      db.close();
    },
  };
}
