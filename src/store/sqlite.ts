// The SQLite store: counters only, no row per hit. Opened in WAL mode, migrated at open.

import { Database, type Statement } from "bun:sqlite";
import { closeSync, lstatSync, openSync } from "node:fs";
import { dayNumber, dayOfHour, dayString, HOUR_MS, hourIndex, isTimeZone, localDay } from "./days";
import { STORE_SITE_LISTED, STORE_UNREACHABLE, STORE_ZONE_UNKNOWN, StoreError } from "./errors";
import { migrate } from "./migrations";
import { MonthCache, type MonthEntry, type MonthSum, monthOf, monthPieces } from "./month-cache";
import {
  type Alert,
  type AlertDevice,
  type AlertKind,
  type Batch,
  type DayFigures,
  type DayRange,
  DIMENSIONS,
  type Dimension,
  type HourFigures,
  type HourRange,
  type KeptAlert,
  type Mark,
  type NameDayFigures,
  type NameFigures,
  type Only,
  PAIR_KINDS,
  type PairKind,
  type PairSide,
  type SendResult,
  type Site,
  type Store,
} from "./types";

export interface OpenOptions {
  /** IANA time zone the day totals are cut in (R24); defaults to UTC. */
  readonly timeZone?: string;
  /** The time a migration records, in epoch milliseconds; the system's by default. */
  readonly now?: () => number;
}

const TOTAL = 0;
const TOTAL_NAME = 0;
const DIMENSION_CODE: Readonly<Record<Dimension, number>> = {
  page: 1,
  referrer: 2,
  campaign: 3,
  browser: 4,
  system: 5,
  size: 6,
  country: 7,
};
const NAME_CACHE_LIMIT = 50_000;
const BUSY_TIMEOUT_MS = 5000;
const HOUR_DAY_CACHE_LIMIT = 10_000;

/** Every time from ?1 to ?2, so that each is looked up in a key that holds the time first. */
const TIMES = `WITH RECURSIVE times(at) AS (
  SELECT ?1 WHERE ?1 <= ?2 UNION ALL SELECT at + 1 FROM times WHERE at < ?2)`;

/** Opens (creating if needed) and migrates the store at `path`; `:memory:` gives a throwaway one. */
export function openStore(path: string, options: OpenOptions = {}): Store {
  const timeZone = options.timeZone ?? "UTC";
  if (!isTimeZone(timeZone)) {
    throw new StoreError(STORE_ZONE_UNKNOWN, "the time zone setting names no known time zone");
  }
  createPrivate(path);
  const db = new Database(path, { create: true, strict: true });
  try {
    db.run("PRAGMA journal_mode = WAL");
    db.run("PRAGMA synchronous = NORMAL");
    db.run(`PRAGMA busy_timeout = ${BUSY_TIMEOUT_MS}`);
    // I1: deleted salts and seen keys are overwritten, not left in free space.
    db.run("PRAGMA secure_delete = ON");
    migrate(db, undefined, options.now?.());
    return new SqliteStore(db, timeZone);
  } catch (error) {
    db.close();
    throw error;
  }
}

/**
 * Refuses a symbolic link at the store path, then creates a missing store file readable and
 * writable by its owner only; SQLite gives the write-ahead log and shared-memory files the same
 * mode. An existing file is left as it is.
 */
function createPrivate(path: string): void {
  if (path === "" || path === ":memory:" || path.startsWith("file:")) return;
  let link = false;
  try {
    link = lstatSync(path).isSymbolicLink();
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
  if (link) throw new StoreError(STORE_UNREACHABLE, "the store setting names a symbolic link");
  // File modes do not apply on Windows.
  if (process.platform === "win32") return;
  try {
    closeSync(openSync(path, "wx", 0o600));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
  }
}

interface CheckpointRow {
  busy: number;
}

interface SiteRow {
  id: number;
  host: string;
  added_at: number;
  last_hit_at: number | null;
}

interface FigureRow {
  key: number;
  page_views: number;
  visits: number;
}

interface NameRow {
  name: string;
  page_views: number;
  visits: number;
}

interface DeviceRow {
  id: string;
  endpoint: string;
  p256dh: string;
  auth: string;
  origin: string;
  added_at: number;
  weekly_since: number | null;
  busy_since: number | null;
  last_send: SendResult | null;
}

/** The column that says since when a kind is on. */
const SINCE: Readonly<Record<AlertKind, string>> = { weekly: "weekly_since", busy: "busy_since" };

function toDevice(row: DeviceRow): AlertDevice {
  const { id, endpoint, p256dh, auth, origin } = row;
  return {
    id,
    endpoint,
    p256dh,
    auth,
    origin,
    addedAt: row.added_at,
    since: { weekly: row.weekly_since, busy: row.busy_since },
    lastSend: row.last_send,
  };
}

interface AlertRow {
  tag: string;
  kind: AlertKind;
  site_id: number;
  day: number;
  raised_at: number;
  title: string;
  body: string;
  path: string;
}

/** The `site_id` of an alert about every site; the ids of sites start at 1. */
const EVERY_SITE = 0;

/** One counter row to write: its key columns in the table's order, and what to add. */
interface Cell {
  readonly key: readonly number[];
  views: number;
  visits: number;
}

function addTo(cells: Map<string, Cell>, key: readonly number[], visit: boolean): void {
  const id = key.join(":");
  let cell = cells.get(id);
  if (cell === undefined) {
    cell = { key, views: 0, visits: 0 };
    cells.set(id, cell);
  }
  cell.views += 1;
  if (visit) cell.visits += 1;
}

function toSite(row: SiteRow): Site {
  return { id: row.id, host: row.host, addedAt: row.added_at, lastHitAt: row.last_hit_at };
}

class SqliteStore implements Store {
  private readonly names = new Map<string, number>();
  private readonly hourDays = new Map<number, number>();
  private readonly findName: Statement;
  private readonly insertName: Statement;
  private readonly upsertHour: Statement;
  private readonly upsertDay: Statement;
  private readonly upsertHourPair: Statement;
  private readonly upsertDayPair: Statement;
  /** Sums over whole months of day counters; see month-cache.ts for when they are forgotten. */
  private readonly months = new MonthCache();
  /**
   * I1: old pages may still sit in the write-ahead log: after a day starts, and at open, since a
   * checkpoint held up before a restart is not remembered.
   */
  private checkpointDue = true;

  constructor(
    private readonly db: Database,
    private readonly timeZone: string,
  ) {
    this.findName = db.prepare("SELECT id FROM names WHERE value = ?");
    this.insertName = db.prepare("INSERT INTO names (value) VALUES (?) RETURNING id");
    const upsert = (table: string, key: string) =>
      db.prepare(
        `INSERT INTO ${table} (${key}, page_views, visits)
         VALUES (${key.replace(/\w+/g, "?")}, ?, ?)
         ON CONFLICT (${key}) DO UPDATE SET
           page_views = page_views + excluded.page_views,
           visits = visits + excluded.visits`,
      );
    this.upsertHour = upsert("hour_counters", "site_id, dimension, hour, name_id");
    this.upsertDay = upsert("day_counters", "site_id, dimension, day, name_id");
    this.upsertHourPair = upsert("hour_pairs", "site_id, kind, hour, page_id, name_id");
    this.upsertDayPair = upsert("day_pairs", "site_id, kind, day, page_id, name_id");
    this.useZone();
  }

  // The day totals follow the zone they were cut in; a new zone rebuilds them.
  private useZone(): void {
    const row = this.db.query("SELECT zone FROM day_zone WHERE id = 1").get() as {
      zone: string;
    } | null;
    if (row?.zone === this.timeZone) return;
    this.db.transaction(() => {
      this.db.run("INSERT OR REPLACE INTO day_zone (id, zone) VALUES (1, ?)", [this.timeZone]);
      if (row !== null) this.rebuild();
    })();
  }

  addSite(host: string, addedAt: number): Site {
    try {
      const row = this.db
        .query("INSERT INTO sites (host, added_at) VALUES (?, ?) RETURNING *")
        .get(host, addedAt) as SiteRow;
      return toSite(row);
    } catch (error) {
      if (error instanceof Error && /UNIQUE/.test(error.message)) {
        throw new StoreError(STORE_SITE_LISTED, "the site is already listed");
      }
      throw error;
    }
  }

  sites(): Site[] {
    const rows = this.db.query("SELECT * FROM sites ORDER BY host").all() as SiteRow[];
    return rows.map(toSite);
  }

  removeSite(siteId: number): boolean {
    let removed = false;
    try {
      this.db.transaction(() => {
        const found = this.db.query("SELECT 1 FROM sites WHERE id = ?").get(siteId);
        if (found === null) return;
        removed = true;
        this.db.run("CREATE TEMP TABLE IF NOT EXISTS removed_names (id INTEGER PRIMARY KEY)");
        this.db.run("DELETE FROM temp.removed_names");
        // Day pairs hold the names of the hourly ones in far fewer rows. Their pages are not
        // read: a hit that adds a pair counts its page too.
        this.db.run(
          `INSERT INTO temp.removed_names
           SELECT DISTINCT name_id FROM hour_counters WHERE site_id = ? AND dimension > 0
           UNION SELECT page_id FROM titles WHERE site_id = ?
           UNION SELECT name_id FROM day_pairs WHERE site_id = ?`,
          [siteId, siteId, siteId],
        );
        this.db.run("DELETE FROM hour_counters WHERE site_id = ?", [siteId]);
        this.db.run("DELETE FROM day_counters WHERE site_id = ?", [siteId]);
        this.db.run("DELETE FROM hour_pairs WHERE site_id = ?", [siteId]);
        this.db.run("DELETE FROM day_pairs WHERE site_id = ?", [siteId]);
        this.db.run("DELETE FROM titles WHERE site_id = ?", [siteId]);
        this.db.run("DELETE FROM marks WHERE site_id = ?", [siteId]);
        this.db.run("DELETE FROM alerts WHERE site_id = ?", [siteId]);
        // A weekly summary can name the site. Its row stays, or it would be raised a second time.
        this.db.run("UPDATE alerts SET title = '', body = '', path = '' WHERE site_id = ?", [
          EVERY_SITE,
        ]);
        this.dropSends();
        this.db.run("DELETE FROM sites WHERE id = ?", [siteId]);
        this.db.run(
          `DELETE FROM names WHERE id IN (
             SELECT id FROM temp.removed_names
             EXCEPT SELECT name_id FROM hour_counters
             EXCEPT SELECT page_id FROM titles
             EXCEPT SELECT name_id FROM day_pairs)`,
        );
        this.db.run("DROP TABLE temp.removed_names");
      })();
    } finally {
      this.names.clear();
      // A later site may be given the same id.
      this.months.forgetSite(siteId);
    }
    return removed;
  }

  applyBatch(batch: Batch): void {
    try {
      this.db.transaction(() => this.apply(batch))();
    } catch (error) {
      // Names interned inside the rolled-back transaction no longer exist.
      this.names.clear();
      throw error;
    }
  }

  private apply(batch: Batch): void {
    const listed = new Set(
      (this.db.query("SELECT id FROM sites").all() as { id: number }[]).map((r) => r.id),
    );
    const hours = new Map<string, Cell>();
    const days = new Map<string, Cell>();
    const hourPairs = new Map<string, Cell>();
    const dayPairs = new Map<string, Cell>();
    const lastHit = new Map<number, number>();

    for (const hit of batch.hits) {
      if (!listed.has(hit.siteId)) continue;
      const hour = hourIndex(hit.at);
      const day = this.dayOf(hour);
      const both = (dimension: number, name: number, visit: boolean) => {
        addTo(hours, [hit.siteId, dimension, hour, name], visit);
        addTo(days, [hit.siteId, dimension, day, name], visit);
      };
      both(TOTAL, TOTAL_NAME, hit.siteVisit);
      for (const dimension of DIMENSIONS) {
        const visit = dimension === "page" ? hit.pageVisit : hit.siteVisit;
        both(DIMENSION_CODE[dimension], this.intern(hit[dimension]), visit);
      }
      const page = this.intern(hit.page);
      for (const kind of PAIR_KINDS) {
        const value = hit.pairs[kind];
        if (value === null) continue;
        const code = DIMENSION_CODE[kind];
        const name = this.intern(value);
        addTo(hourPairs, [hit.siteId, code, hour, page, name], hit.pageVisit);
        addTo(dayPairs, [hit.siteId, code, day, page, name], hit.pageVisit);
      }
      lastHit.set(hit.siteId, Math.max(lastHit.get(hit.siteId) ?? hit.at, hit.at));
    }

    const write = (cells: Map<string, Cell>, upsert: Statement) => {
      for (const { key, views, visits } of cells.values()) upsert.run(...key, views, visits);
    };
    write(hours, this.upsertHour);
    write(days, this.upsertDay);
    write(hourPairs, this.upsertHourPair);
    write(dayPairs, this.upsertDayPair);
    const written = new Set<string>();
    for (const { key } of days.values()) {
      const [site, , day] = key as [number, number, number, number];
      written.add(`${site}:${monthOf(day)}`);
    }
    for (const key of written) {
      const [site, month] = key.split(":") as [string, string];
      this.months.forgetMonth(Number(site), month);
    }
    for (const [site, at] of lastHit) {
      this.db.run("UPDATE sites SET last_hit_at = max(coalesce(last_hit_at, ?), ?) WHERE id = ?", [
        at,
        at,
        site,
      ]);
    }
    for (const change of batch.titles ?? []) {
      if (!listed.has(change.siteId)) continue;
      const page = this.intern(change.page);
      if (change.title === "") {
        this.db.run("DELETE FROM titles WHERE site_id = ? AND page_id = ?", [change.siteId, page]);
      } else {
        this.db.run(
          `INSERT INTO titles (site_id, page_id, title) VALUES (?, ?, ?)
           ON CONFLICT (site_id, page_id) DO UPDATE SET title = excluded.title`,
          [change.siteId, page, change.title],
        );
      }
    }
    for (const key of batch.seen ?? []) {
      this.db.run("INSERT OR IGNORE INTO seen (key) VALUES (?)", [key]);
    }
  }

  private intern(value: string): number {
    const cached = this.names.get(value);
    if (cached !== undefined) return cached;
    const row = (this.findName.get(value) ?? this.insertName.get(value)) as { id: number };
    if (this.names.size >= NAME_CACHE_LIMIT) this.names.clear();
    this.names.set(value, row.id);
    return row.id;
  }

  private lookup(value: string): number | null {
    const cached = this.names.get(value);
    if (cached !== undefined) return cached;
    const row = this.findName.get(value) as { id: number } | null;
    return row?.id ?? null;
  }

  private dayOf(hour: number): number {
    let day = this.hourDays.get(hour);
    if (day === undefined) {
      day = dayOfHour(hour, this.timeZone);
      if (this.hourDays.size >= HOUR_DAY_CACHE_LIMIT) this.hourDays.clear();
      this.hourDays.set(hour, day);
    }
    return day;
  }

  daySalt(day: string): Uint8Array | null {
    const row = this.db.query("SELECT value FROM salt WHERE day = ?").get(dayNumber(day)) as {
      value: Uint8Array;
    } | null;
    return row?.value ?? null;
  }

  startDay(day: string, salt: Uint8Array): void {
    const number = dayNumber(day);
    this.db.transaction(() => {
      this.db.run("DELETE FROM salt");
      this.db.run("DELETE FROM seen");
      this.db.run("INSERT INTO salt (day, value) VALUES (?, ?)", [number, salt]);
    })();
    // I1: the write-ahead log still holds the old pages until it is copied back and emptied.
    this.checkpointDue = true;
    this.checkpoint();
  }

  checkpoint(): boolean {
    if (!this.checkpointDue) return true;
    // A reader still on the log makes the checkpoint report busy rather than fail; it is tried
    // again on the next call, so nothing waits for the reader here.
    this.db.run("PRAGMA busy_timeout = 0");
    try {
      const row = this.db.query("PRAGMA wal_checkpoint(TRUNCATE)").get() as CheckpointRow | null;
      this.checkpointDue = row === null || row.busy !== 0;
    } finally {
      this.db.run(`PRAGMA busy_timeout = ${BUSY_TIMEOUT_MS}`);
    }
    return !this.checkpointDue;
  }

  isSeen(key: Uint8Array): boolean {
    return this.db.query("SELECT 1 FROM seen WHERE key = ?").get(key) !== null;
  }

  days(range: DayRange, only?: Only): DayFigures[] {
    const rows = this.series(
      "day_counters",
      "day",
      range.siteId,
      [dayNumber(range.from), dayNumber(range.to)],
      only,
    );
    return rows.map((r) => ({ day: dayString(r.key), pageViews: r.page_views, visits: r.visits }));
  }

  hours(range: HourRange, only?: Only): HourFigures[] {
    const rows = this.series("hour_counters", "hour", range.siteId, hourBounds(range), only);
    return rows.map((r) => ({ hour: r.key * HOUR_MS, pageViews: r.page_views, visits: r.visits }));
  }

  private series(
    table: string,
    time: string,
    siteId: number,
    [from, to]: [number, number],
    only: Only | undefined,
  ): FigureRow[] {
    if (only !== undefined) {
      const name = this.lookup(only.name);
      if (name === null) return [];
      // The key holds the time before the name: over a range it would read every name of the site.
      // Asked for one time after another, each is found in the key.
      return this.db
        .query(
          `${TIMES} SELECT c.${time} AS key, c.page_views, c.visits FROM times CROSS JOIN ${table} c
             ON c.site_id = ?3 AND c.dimension = ?4 AND c.${time} = times.at AND c.name_id = ?5
           ORDER BY times.at`,
        )
        .all(from, to, siteId, DIMENSION_CODE[only.dimension], name) as FigureRow[];
    }
    return this.db
      .query(
        `SELECT ${time} AS key, page_views, visits FROM ${table}
         WHERE site_id = ? AND dimension = ? AND ${time} BETWEEN ? AND ? AND name_id = ?
         ORDER BY ${time}`,
      )
      .all(siteId, TOTAL, from, to, TOTAL_NAME) as FigureRow[];
  }

  // Whole months come from the month cache, summed once; the days around them are read live.
  dayBreakdown(range: DayRange, dimension: Dimension): NameFigures[] {
    const code = DIMENSION_CODE[dimension];
    const pieces = monthPieces(dayNumber(range.from), dayNumber(range.to));
    if (!pieces.some((piece) => piece.whole)) {
      return this.breakdown("day_counters", "day", range.siteId, dimension, [
        dayNumber(range.from),
        dayNumber(range.to),
      ]);
    }
    const totals = new Map<string, { pageViews: number; visits: number }>();
    const add = (name: string, pageViews: number, visits: number) => {
      const total = totals.get(name);
      if (total === undefined) totals.set(name, { pageViews, visits });
      else {
        total.pageViews += pageViews;
        total.visits += visits;
      }
    };
    for (const piece of pieces) {
      if (piece.whole) {
        for (const [name, sum] of this.wholeMonth(range.siteId, code, piece.month, piece)) {
          if (sum !== null) add(name, sum.pageViews, sum.visits);
        }
      } else {
        const live = this.breakdown("day_counters", "day", range.siteId, dimension, [
          piece.from,
          piece.to,
        ]);
        for (const row of live) add(row.name, row.pageViews, row.visits);
      }
    }
    return [...totals]
      .sort(([a], [b]) => compareNames(a, b))
      .map(([name, total]) => ({ name, ...total }));
  }

  // Every value of one site, dimension and month, summed once and then kept.
  private wholeMonth(
    siteId: number,
    code: number,
    month: string,
    days: { from: number; to: number },
  ): Map<string, MonthSum | null> {
    const held = this.months.get(siteId, code, month);
    if (held?.complete) return held.sums;
    const rows = this.db
      .query(
        `SELECT n.value AS name, g.page_views, g.visits, g.last_day
         FROM (SELECT name_id, sum(page_views) AS page_views, sum(visits) AS visits,
                 max(day) AS last_day FROM day_counters
               WHERE site_id = ? AND dimension = ? AND day BETWEEN ? AND ?
               GROUP BY name_id) g
         JOIN names n ON n.id = g.name_id`,
      )
      .all(siteId, code, days.from, days.to) as (NameRow & { last_day: number })[];
    const sums = new Map<string, MonthSum | null>(
      rows.map((r) => [r.name, { pageViews: r.page_views, visits: r.visits, lastDay: r.last_day }]),
    );
    this.months.set(siteId, code, month, { complete: true, sums });
    return sums;
  }

  dayNameSeries(
    range: DayRange,
    dimension: Dimension,
    names: readonly string[],
    by: "day" | "month" = "day",
  ): NameDayFigures[] {
    const wanted = new Map<string, number>();
    for (const name of names) {
      const id = this.lookup(name);
      if (id !== null) wanted.set(name, id);
    }
    if (wanted.size === 0) return [];
    const code = DIMENSION_CODE[dimension];
    const from = dayNumber(range.from);
    const to = dayNumber(range.to);
    if (by === "day") return this.nameRows(range.siteId, code, [[from, to]], [...wanted.values()]);

    // A month is keyed by its last counted day, so it falls inside the month and after the site
    // was added. Whole months come from the month cache; the rest is summed in SQL.
    const pieces = monthPieces(from, to);
    const out = this.nameRows(
      range.siteId,
      code,
      pieces.filter((piece) => !piece.whole).map((piece) => [piece.from, piece.to]),
      [...wanted.values()],
      true,
    );
    const whole = pieces.filter((piece) => piece.whole);
    const entries = whole.map((piece) => {
      const entry: MonthEntry = this.months.get(range.siteId, code, piece.month) ?? {
        complete: false,
        sums: new Map(),
      };
      const missing = entry.complete ? [] : [...wanted.keys()].filter((n) => !entry.sums.has(n));
      return { piece, entry, missing };
    });
    const short = entries.filter((e) => e.missing.length > 0);
    if (short.length > 0) {
      const ids = [...new Set(short.flatMap((e) => e.missing))].map((n) => wanted.get(n) as number);
      const found = new Map<string, MonthSum>();
      const rows = this.nameRows(
        range.siteId,
        code,
        short.map((e) => [e.piece.from, e.piece.to]),
        ids,
        true,
      );
      for (const row of rows) {
        const key = `${monthOf(dayNumber(row.day))}:${row.name}`;
        found.set(key, {
          pageViews: row.pageViews,
          visits: row.visits,
          lastDay: dayNumber(row.day),
        });
      }
      for (const { piece, entry, missing } of short) {
        for (const name of missing) {
          entry.sums.set(name, found.get(`${piece.month}:${name}`) ?? null);
        }
        this.months.set(range.siteId, code, piece.month, entry);
      }
    }
    for (const { entry } of entries) {
      for (const name of wanted.keys()) {
        const sum = entry.sums.get(name);
        if (sum) {
          out.push({
            name,
            day: dayString(sum.lastDay),
            pageViews: sum.pageViews,
            visits: sum.visits,
          });
        }
      }
    }
    return out.sort((a, b) => compareNames(a.name, b.name) || (a.day < b.day ? -1 : 1));
  }

  // Figures of the given names over runs of days, per day or summed per month. Each day and name
  // is looked up in the key (site, dimension, day, name) instead of scanning every name.
  private nameRows(
    siteId: number,
    code: number,
    runs: readonly (readonly [number, number])[],
    ids: readonly number[],
    month = false,
  ): NameDayFigures[] {
    const days = runs.flatMap(([from, to]) =>
      Array.from({ length: Math.max(0, to - from + 1) }, (_, i) => from + i),
    );
    if (days.length === 0 || ids.length === 0) return [];
    const rows = this.db
      .query(
        `SELECT n.value AS name, ${month ? "max(c.day)" : "c.day"} AS key,
           ${month ? "sum(c.page_views)" : "c.page_views"} AS page_views,
           ${month ? "sum(c.visits)" : "c.visits"} AS visits
         FROM day_counters c JOIN names n ON n.id = c.name_id
         WHERE c.site_id = ? AND c.dimension = ?
           AND c.day IN (${days.map(() => "?").join(", ")})
           AND c.name_id IN (${ids.map(() => "?").join(", ")})
         ${month ? "GROUP BY c.name_id, strftime('%Y-%m', c.day * 86400, 'unixepoch')" : ""}
         ORDER BY n.value, key`,
      )
      .all(siteId, code, ...days, ...ids) as (FigureRow & { name: string })[];
    return namedDays(rows);
  }

  valueSeries(range: DayRange, dimension: Dimension, by: "day" | "month"): NameDayFigures[] {
    const from = dayNumber(range.from);
    const to = dayNumber(range.to);
    const code = DIMENSION_CODE[dimension];
    if (by === "day") {
      const rows = this.db
        .query(
          `SELECT n.value AS name, c.day AS key, c.page_views, c.visits
           FROM day_counters c JOIN names n ON n.id = c.name_id
           WHERE c.site_id = ? AND c.dimension = ? AND c.day BETWEEN ? AND ?`,
        )
        .all(range.siteId, code, from, to) as (FigureRow & { name: string })[];
      return namedDays(rows);
    }
    return monthPieces(from, to).flatMap((piece) => {
      const day = dayString(piece.to);
      if (!piece.whole) {
        return this.breakdown("day_counters", "day", range.siteId, dimension, [
          piece.from,
          piece.to,
        ]).map((row) => ({ ...row, day }));
      }
      const out: NameDayFigures[] = [];
      for (const [name, sum] of this.wholeMonth(range.siteId, code, piece.month, piece)) {
        if (sum !== null) out.push({ name, day, pageViews: sum.pageViews, visits: sum.visits });
      }
      return out;
    });
  }

  hourBreakdown(range: HourRange, dimension: Dimension): NameFigures[] {
    return this.breakdown("hour_counters", "hour", range.siteId, dimension, hourBounds(range));
  }

  private breakdown(
    table: string,
    time: string,
    siteId: number,
    dimension: Dimension,
    [from, to]: [number, number],
  ): NameFigures[] {
    const rows = this.db
      .query(
        // Summed first, then named: one name lookup per value, not one per counter row.
        `SELECT n.value AS name, g.page_views, g.visits
         FROM (SELECT name_id, sum(page_views) AS page_views, sum(visits) AS visits FROM ${table}
               WHERE site_id = ? AND dimension = ? AND ${time} BETWEEN ? AND ?
               GROUP BY name_id) g
         JOIN names n ON n.id = g.name_id ORDER BY n.value`,
      )
      .all(siteId, DIMENSION_CODE[dimension], from, to) as NameRow[];
    return rows.map((r) => ({ name: r.name, pageViews: r.page_views, visits: r.visits }));
  }

  dayPairs(range: DayRange, kind: PairKind, side: PairSide): NameFigures[] {
    const bounds: [number, number] = [dayNumber(range.from), dayNumber(range.to)];
    return this.pairs("day_pairs", "day", range.siteId, kind, bounds, side);
  }

  pairSeries(
    range: DayRange,
    kind: PairKind,
    side: PairSide,
    by: "day" | "month",
  ): NameDayFigures[] {
    const from = dayNumber(range.from);
    const to = dayNumber(range.to);
    if (by === "month") {
      // A month at a time: summing them in one query would sort every pair of the range.
      return monthPieces(from, to).flatMap((piece) => {
        const day = dayString(piece.to);
        const bounds: [number, number] = [piece.from, piece.to];
        return this.pairs("day_pairs", "day", range.siteId, kind, bounds, side).map((row) => ({
          ...row,
          day,
        }));
      });
    }
    const id = this.lookup("page" in side ? side.page : side.name);
    if (id === null) return [];
    const [column, source] = pairSource("day_pairs", "day", side);
    const rows = this.db
      .query(
        `${TIMES} SELECT n.value AS name, c.day AS key, c.page_views, c.visits
         FROM (SELECT c.${column} AS id, c.day, c.page_views, c.visits FROM ${source}) c
         JOIN names n ON n.id = c.id`,
      )
      .all(from, to, range.siteId, DIMENSION_CODE[kind], id) as (FigureRow & { name: string })[];
    return namedDays(rows);
  }

  hourPairs(range: HourRange, kind: PairKind, side: PairSide): NameFigures[] {
    return this.pairs("hour_pairs", "hour", range.siteId, kind, hourBounds(range), side);
  }

  private pairs(
    table: string,
    time: string,
    siteId: number,
    kind: PairKind,
    [from, to]: [number, number],
    side: PairSide,
  ): NameFigures[] {
    const id = this.lookup("page" in side ? side.page : side.name);
    if (id === null) return [];
    const [column, source] = pairSource(table, time, side);
    const rows = this.db
      .query(
        `${TIMES} SELECT n.value AS name, g.page_views, g.visits
         FROM (SELECT c.${column} AS id, sum(c.page_views) AS page_views, sum(c.visits) AS visits
               FROM ${source} GROUP BY c.${column}) g
         JOIN names n ON n.id = g.id ORDER BY n.value`,
      )
      .all(from, to, siteId, DIMENSION_CODE[kind], id) as NameRow[];
    return rows.map((r) => ({ name: r.name, pageViews: r.page_views, visits: r.visits }));
  }

  pairsOn(siteId: number, day: string, kind: PairKind): { page: string; name: string }[] {
    return this.db
      .query(
        `SELECT p.value AS page, n.value AS name FROM day_pairs c
         JOIN names p ON p.id = c.page_id JOIN names n ON n.id = c.name_id
         WHERE c.site_id = ? AND c.kind = ? AND c.day = ?`,
      )
      .all(siteId, DIMENSION_CODE[kind], dayNumber(day)) as { page: string; name: string }[];
  }

  pairsSince(site: Pick<Site, "addedAt">): string {
    const { began_at: began } = this.db
      .query("SELECT began_at FROM pair_start WHERE id = 1")
      .get() as { began_at: number };
    if (site.addedAt >= began) return localDay(site.addedAt, this.timeZone);
    // The first whole hour, and the first day from which every hour is whole.
    const hour = Math.ceil(began / HOUR_MS);
    const day = this.dayOf(hour);
    const whole = this.dayOf(hour - 1) < day ? day : day + 1;
    // Added on that day all the same, before counting began: in the hour that holds midnight, in a
    // zone off by part of an hour. That day lacks the hits in between.
    const added = dayNumber(localDay(site.addedAt, this.timeZone));
    return dayString(Math.max(whole, added + 1));
  }

  titles(siteId: number): Map<string, string> {
    const rows = this.db
      .query(
        `SELECT n.value AS page, t.title FROM titles t JOIN names n ON n.id = t.page_id
         WHERE t.site_id = ?`,
      )
      .all(siteId) as { page: string; title: string }[];
    return new Map(rows.map((r) => [r.page, r.title]));
  }

  marks(siteId: number): Mark[] {
    const rows = this.db
      .query("SELECT day, text FROM marks WHERE site_id = ? ORDER BY day DESC")
      .all(siteId) as { day: number; text: string }[];
    return rows.map((r) => ({ day: dayString(r.day), text: r.text }));
  }

  setMark(siteId: number, mark: Mark): void {
    this.db.run(
      `INSERT INTO marks (site_id, day, text) SELECT id, ?, ? FROM sites WHERE id = ?
       ON CONFLICT (site_id, day) DO UPDATE SET text = excluded.text`,
      [dayNumber(mark.day), mark.text, siteId],
    );
  }

  removeMark(siteId: number, day: string): boolean {
    return (
      this.db.run("DELETE FROM marks WHERE site_id = ? AND day = ?", [siteId, dayNumber(day)])
        .changes > 0
    );
  }

  signingKey(): string | null {
    const row = this.db.query("SELECT value FROM push_key WHERE id = 1").get() as {
      value: string;
    } | null;
    return row?.value ?? null;
  }

  keepSigningKey(key: string): string {
    this.db.run("INSERT OR IGNORE INTO push_key (id, value) VALUES (1, ?)", [key]);
    return this.signingKey() ?? key;
  }

  devices(): AlertDevice[] {
    const rows = this.db.query("SELECT * FROM devices ORDER BY added_at, id").all() as DeviceRow[];
    return rows.map(toDevice);
  }

  device(id: string): AlertDevice | null {
    const row = this.db.query("SELECT * FROM devices WHERE id = ?").get(id) as DeviceRow | null;
    return row === null ? null : toDevice(row);
  }

  addDevice(device: AlertDevice, replaces: string | null, limit: number): boolean {
    return this.db.transaction(() => {
      const { others } = this.db
        .query(
          "SELECT count(*) AS others FROM devices WHERE id IS NOT ? AND id <> ? AND endpoint <> ?",
        )
        .get(replaces, device.id, device.endpoint) as { others: number };
      if (others >= limit) return false;
      this.db.run("DELETE FROM devices WHERE id IS ? OR id = ? OR endpoint = ?", [
        replaces,
        device.id,
        device.endpoint,
      ]);
      this.dropSends();
      this.db.run(
        `INSERT INTO devices
           (id, endpoint, p256dh, auth, origin, added_at, weekly_since, busy_since, last_send)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          device.id,
          device.endpoint,
          device.p256dh,
          device.auth,
          device.origin,
          device.addedAt,
          device.since.weekly,
          device.since.busy,
          device.lastSend,
        ],
      );
      return true;
    })();
  }

  switchDevice(id: string, kind: AlertKind, since: number | null): boolean {
    const column = SINCE[kind];
    const to = since === null ? "NULL" : `coalesce(${column}, ?)`;
    return this.db.transaction(() => {
      const values = since === null ? [id] : [since, id];
      const { changes } = this.db.run(`UPDATE devices SET ${column} = ${to} WHERE id = ?`, values);
      this.db.run(
        "DELETE FROM devices WHERE id = ? AND weekly_since IS NULL AND busy_since IS NULL",
        [id],
      );
      this.dropSends();
      return changes > 0;
    })();
  }

  removeDevice(id: string): boolean {
    return this.db.transaction(() => {
      const { changes } = this.db.run("DELETE FROM devices WHERE id = ?", [id]);
      this.dropSends();
      return changes > 0;
    })();
  }

  recordSend(id: string, result: SendResult, done: string | null): void {
    this.db.transaction(() => {
      this.db.run("UPDATE devices SET last_send = ? WHERE id = ?", [result, id]);
      // The device or the alert may have gone while the message was on its way.
      this.db.run(
        `INSERT OR IGNORE INTO alert_sends (tag, device_id)
         SELECT a.tag, d.id FROM alerts a JOIN devices d ON d.id = ? WHERE a.tag = ?`,
        [id, done],
      );
    })();
  }

  addAlert(alert: Alert): boolean {
    // The usual setting can lose the last writes in a power cut. A message sent and then forgotten
    // would be raised again under another tag, and the device would show both (R456).
    this.db.run("PRAGMA synchronous = FULL");
    try {
      const { changes } = this.db.run(
        `INSERT INTO alerts (tag, kind, site_id, day, raised_at, title, body, path)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (kind, site_id, day) DO NOTHING`,
        [
          alert.tag,
          alert.kind,
          alert.siteId ?? EVERY_SITE,
          dayNumber(alert.day),
          alert.raisedAt,
          alert.title,
          alert.body,
          alert.path,
        ],
      );
      return changes > 0;
    } finally {
      this.db.run("PRAGMA synchronous = NORMAL");
    }
  }

  alerts(): KeptAlert[] {
    const rows = this.db
      .query("SELECT * FROM alerts ORDER BY raised_at, kind, site_id")
      .all() as AlertRow[];
    const sends = this.db.query("SELECT tag, device_id FROM alert_sends").all() as {
      tag: string;
      device_id: string;
    }[];
    return rows.map(({ tag, kind, site_id, day, raised_at, title, body, path }) => ({
      tag,
      kind,
      siteId: site_id === EVERY_SITE ? null : site_id,
      day: dayString(day),
      raisedAt: raised_at,
      title,
      body,
      path,
      doneFor: sends.filter((send) => send.tag === tag).map((send) => send.device_id),
    }));
  }

  dropAlerts(raisedBy: number, day: string): void {
    this.db.transaction(() => {
      this.db.run("DELETE FROM alerts WHERE raised_at <= ? AND day < ?", [
        raisedBy,
        dayNumber(day),
      ]);
      this.dropSends();
    })();
  }

  /** Forgets the sends of alerts and devices that are gone; run where either is deleted. */
  private dropSends(): void {
    this.db.run(
      `DELETE FROM alert_sends WHERE tag NOT IN (SELECT tag FROM alerts)
         OR device_id NOT IN (SELECT id FROM devices)`,
    );
  }

  rebuildDayTotals(): void {
    this.db.transaction(() => this.rebuild())();
  }

  // Day totals are a function of the hourly counters and the zone, nothing else.
  private rebuild(): void {
    this.months.clear();
    this.db.run("DELETE FROM day_counters");
    this.db.run(
      "CREATE TEMP TABLE IF NOT EXISTS hour_day (hour INTEGER PRIMARY KEY, day INTEGER NOT NULL)",
    );
    this.db.run("DELETE FROM temp.hour_day");
    const hours = this.db.query("SELECT DISTINCT hour FROM hour_counters").all() as {
      hour: number;
    }[];
    const insert = this.db.prepare("INSERT INTO temp.hour_day (hour, day) VALUES (?, ?)");
    for (const { hour } of hours) insert.run(hour, this.dayOf(hour));
    insert.finalize();
    this.db.run(
      `INSERT INTO day_counters (site_id, dimension, day, name_id, page_views, visits)
       SELECT c.site_id, c.dimension, d.day, c.name_id, sum(c.page_views), sum(c.visits)
       FROM hour_counters c JOIN temp.hour_day d ON d.hour = c.hour
       GROUP BY c.site_id, c.dimension, d.day, c.name_id`,
    );
    this.rebuildPairs();
    this.db.run("DROP TABLE temp.hour_day");
  }

  // One day of one site and kind at a time: a site at its limits has 200,000 hourly pairs a day, and
  // sorting years of them at once would fill the temporary folder.
  private rebuildPairs(): void {
    this.db.run("DELETE FROM day_pairs");
    this.db.run("CREATE INDEX temp.hour_day_by_day ON hour_day (day, hour)");
    const days = this.db.query("SELECT DISTINCT day FROM temp.hour_day ORDER BY day").all() as {
      day: number;
    }[];
    const insert = this.db.prepare(
      `INSERT INTO day_pairs (site_id, kind, day, page_id, name_id, page_views, visits)
       SELECT ?1, ?2, ?3, c.page_id, c.name_id, sum(c.page_views), sum(c.visits)
       FROM temp.hour_day d CROSS JOIN hour_pairs c
         ON c.site_id = ?1 AND c.kind = ?2 AND c.hour = d.hour
       WHERE d.day = ?3 GROUP BY c.page_id, c.name_id`,
    );
    for (const { id } of this.db.query("SELECT id FROM sites").all() as { id: number }[]) {
      for (const kind of PAIR_KINDS) {
        for (const { day } of days) insert.run(id, DIMENSION_CODE[kind], day);
      }
    }
    insert.finalize();
  }

  // Prepared statements hold the file open until finalized (Windows cannot then remove it).
  close(): void {
    for (const statement of [
      this.findName,
      this.insertName,
      this.upsertHour,
      this.upsertDay,
      this.upsertHourPair,
      this.upsertDayPair,
    ]) {
      statement.finalize();
    }
    this.db.close(true);
  }
}

// SQLite orders text by its bytes in UTF-8, which is code point order; JavaScript compares UTF-16
// units, which differs once a name holds characters beyond U+FFFF.
function compareNames(a: string, b: string): number {
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i++) {
    const x = a.charCodeAt(i);
    const y = b.charCodeAt(i);
    if (x !== y) return codeOrder(x) - codeOrder(y);
  }
  return a.length - b.length;
}

function codeOrder(unit: number): number {
  if (unit < 0xd800) return unit;
  return unit < 0xe000 ? unit + 0x2000 : unit - 0x800;
}

/**
 * The other side's column of the pairs of a page or a name (?5) of a site (?3) and kind (?4), and
 * where they are read. A page is found in the key one time after another, as in `series`. A name
 * over days is found in the index; over hours, every pair of those hours is read.
 */
function pairSource(table: string, time: string, side: PairSide): [string, string] {
  return "page" in side
    ? [
        "name_id",
        `times CROSS JOIN ${table} c ON c.site_id = ?3 AND c.kind = ?4
           AND c.${time} = times.at AND c.page_id = ?5`,
      ]
    : [
        "page_id",
        `${table} c WHERE c.site_id = ?3 AND c.kind = ?4
           AND c.${time} BETWEEN ?1 AND ?2 AND c.name_id = ?5`,
      ];
}

/** Rows of many names by day number, as figures; a day is written out once, not once a row. */
function namedDays(rows: readonly (FigureRow & { name: string })[]): NameDayFigures[] {
  const days = new Map<number, string>();
  return rows.map(({ name, key, page_views: pageViews, visits }) => {
    let day = days.get(key);
    if (day === undefined) {
      day = dayString(key);
      days.set(key, day);
    }
    return { name, day, pageViews, visits };
  });
}

function hourBounds(range: HourRange): [number, number] {
  return [hourIndex(range.from), hourIndex(range.to)];
}
