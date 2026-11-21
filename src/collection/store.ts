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

/** One dataset in one run (R17). `reason` is null on success. */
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
  logRun(entry: RunLogEntry): void;
  readHourly(): HourlyRow[];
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
];

export const STORE_FILE = "vigia.sqlite";

export function hourIso(date: Date): string {
  return date.toISOString().replace(".000Z", "Z");
}

export function hourKey(site: string, hour: string): string {
  return `${site}|${hour}`;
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

  return {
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
