// The SQLite store: counters only, no row per hit. Opened in WAL mode, migrated at open.

import { Database, type Statement } from "bun:sqlite";
import { dayNumber, dayOfHour, dayString, HOUR_MS, hourIndex, isTimeZone } from "./days";
import { STORE_SITE_LISTED, STORE_ZONE_UNKNOWN, StoreError } from "./errors";
import { migrate } from "./migrations";
import {
  type Batch,
  type DayFigures,
  type DayRange,
  DIMENSIONS,
  type Dimension,
  type HourFigures,
  type HourRange,
  type NameDayFigures,
  type NameFigures,
  type Only,
  type Site,
  type Store,
} from "./types";

export interface OpenOptions {
  /** IANA time zone the day totals are cut in (R24); defaults to UTC. */
  readonly timeZone?: string;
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
const HOUR_DAY_CACHE_LIMIT = 10_000;

/** Opens (creating if needed) and migrates the store at `path`; `:memory:` gives a throwaway one. */
export function openStore(path: string, options: OpenOptions = {}): Store {
  const timeZone = options.timeZone ?? "UTC";
  if (!isTimeZone(timeZone)) {
    throw new StoreError(STORE_ZONE_UNKNOWN, "the time zone setting names no known time zone");
  }
  const db = new Database(path, { create: true, strict: true });
  try {
    db.run("PRAGMA journal_mode = WAL");
    db.run("PRAGMA synchronous = NORMAL");
    db.run("PRAGMA busy_timeout = 5000");
    // I1: deleted salts and seen keys are overwritten, not left in free space.
    db.run("PRAGMA secure_delete = ON");
    migrate(db);
    return new SqliteStore(db, timeZone);
  } catch (error) {
    db.close();
    throw error;
  }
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

type Cell = [
  site: number,
  dimension: number,
  time: number,
  name: number,
  views: number,
  visits: number,
];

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

  constructor(
    private readonly db: Database,
    private readonly timeZone: string,
  ) {
    this.findName = db.prepare("SELECT id FROM names WHERE value = ?");
    this.insertName = db.prepare("INSERT INTO names (value) VALUES (?) RETURNING id");
    const upsert = (table: string, time: string) =>
      db.prepare(
        `INSERT INTO ${table} (site_id, dimension, ${time}, name_id, page_views, visits)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT (site_id, dimension, ${time}, name_id) DO UPDATE SET
           page_views = page_views + excluded.page_views,
           visits = visits + excluded.visits`,
      );
    this.upsertHour = upsert("hour_counters", "hour");
    this.upsertDay = upsert("day_counters", "day");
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
        this.db.run(
          `INSERT INTO temp.removed_names
           SELECT DISTINCT name_id FROM hour_counters WHERE site_id = ? AND dimension > 0
           UNION SELECT page_id FROM titles WHERE site_id = ?`,
          [siteId, siteId],
        );
        this.db.run("DELETE FROM hour_counters WHERE site_id = ?", [siteId]);
        this.db.run("DELETE FROM day_counters WHERE site_id = ?", [siteId]);
        this.db.run("DELETE FROM titles WHERE site_id = ?", [siteId]);
        this.db.run("DELETE FROM sites WHERE id = ?", [siteId]);
        this.db.run(
          `DELETE FROM names WHERE id IN (
             SELECT id FROM temp.removed_names
             EXCEPT SELECT name_id FROM hour_counters
             EXCEPT SELECT page_id FROM titles)`,
        );
        this.db.run("DROP TABLE temp.removed_names");
      })();
    } finally {
      this.names.clear();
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
    const add = (
      cells: Map<string, Cell>,
      site: number,
      dimension: number,
      time: number,
      name: number,
      visit: boolean,
    ) => {
      const key = `${site}:${dimension}:${time}:${name}`;
      const cell = cells.get(key);
      if (cell === undefined) cells.set(key, [site, dimension, time, name, 1, visit ? 1 : 0]);
      else {
        cell[4] += 1;
        if (visit) cell[5] += 1;
      }
    };
    const lastHit = new Map<number, number>();

    for (const hit of batch.hits) {
      if (!listed.has(hit.siteId)) continue;
      const hour = hourIndex(hit.at);
      const day = this.dayOf(hour);
      const both = (dimension: number, name: number, visit: boolean) => {
        add(hours, hit.siteId, dimension, hour, name, visit);
        add(days, hit.siteId, dimension, day, name, visit);
      };
      both(TOTAL, TOTAL_NAME, hit.siteVisit);
      for (const dimension of DIMENSIONS) {
        const visit = dimension === "page" ? hit.pageVisit : hit.siteVisit;
        both(DIMENSION_CODE[dimension], this.intern(hit[dimension]), visit);
      }
      lastHit.set(hit.siteId, Math.max(lastHit.get(hit.siteId) ?? hit.at, hit.at));
    }

    for (const cell of hours.values()) this.upsertHour.run(...cell);
    for (const cell of days.values()) this.upsertDay.run(...cell);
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
    this.db.run("PRAGMA wal_checkpoint(TRUNCATE)");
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
    let dimension = TOTAL;
    let name: number | null = TOTAL_NAME;
    if (only !== undefined) {
      dimension = DIMENSION_CODE[only.dimension];
      name = this.lookup(only.name);
      if (name === null) return [];
    }
    return this.db
      .query(
        `SELECT ${time} AS key, page_views, visits FROM ${table}
         WHERE site_id = ? AND dimension = ? AND ${time} BETWEEN ? AND ? AND name_id = ?
         ORDER BY ${time}`,
      )
      .all(siteId, dimension, from, to, name) as FigureRow[];
  }

  dayBreakdown(range: DayRange, dimension: Dimension): NameFigures[] {
    return this.breakdown("day_counters", "day", range.siteId, dimension, [
      dayNumber(range.from),
      dayNumber(range.to),
    ]);
  }

  dayNameSeries(
    range: DayRange,
    dimension: Dimension,
    names: readonly string[],
    by: "day" | "month" = "day",
  ): NameDayFigures[] {
    const ids = names.map((name) => this.lookup(name)).filter((id): id is number => id !== null);
    if (ids.length === 0) return [];
    // A month is keyed by its last counted day, so it falls inside the month and after the site
    // was added; summing in SQL keeps a 12-month read to one row per name and month. Each day and
    // name is looked up in the key (site, dimension, day, name) instead of scanning every name.
    const month = by === "month";
    const from = dayNumber(range.from);
    const days = Array.from(
      { length: Math.max(0, dayNumber(range.to) - from + 1) },
      (_, i) => from + i,
    );
    if (days.length === 0) return [];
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
      .all(range.siteId, DIMENSION_CODE[dimension], ...days, ...ids) as (FigureRow & {
      name: string;
    })[];
    return rows.map((r) => ({
      name: r.name,
      day: dayString(r.key),
      pageViews: r.page_views,
      visits: r.visits,
    }));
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

  titles(siteId: number): Map<string, string> {
    const rows = this.db
      .query(
        `SELECT n.value AS page, t.title FROM titles t JOIN names n ON n.id = t.page_id
         WHERE t.site_id = ?`,
      )
      .all(siteId) as { page: string; title: string }[];
    return new Map(rows.map((r) => [r.page, r.title]));
  }

  rebuildDayTotals(): void {
    this.db.transaction(() => this.rebuild())();
  }

  // Day totals are a function of the hourly counters and the zone, nothing else.
  private rebuild(): void {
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
    this.db.run("DROP TABLE temp.hour_day");
  }

  // Prepared statements hold the file open until finalized (Windows cannot then remove it).
  close(): void {
    for (const statement of [this.findName, this.insertName, this.upsertHour, this.upsertDay]) {
      statement.finalize();
    }
    this.db.close(true);
  }
}

function hourBounds(range: HourRange): [number, number] {
  return [hourIndex(range.from), hourIndex(range.to)];
}
