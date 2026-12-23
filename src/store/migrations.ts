// Schema changes, numbered from 1 and forward-only. The version lives in `PRAGMA user_version`.

import type { Database } from "bun:sqlite";
import { STORE_NEWER, StoreError } from "./errors";

export interface Migration {
  readonly version: number;
  /** `now` is when the store is migrated, in epoch milliseconds. */
  up(db: Database, now: number): void;
}

// Counter tables: dimension 0 is the site's total (name_id 0), 1 to 7 follow DIMENSIONS.
// Hours are UTC hours since the epoch; days are calendar days since the epoch in the
// store's time zone (day_zone). The key order serves reads by site, dimension and range.
const SCHEMA_1 = `
CREATE TABLE sites (
  id INTEGER PRIMARY KEY,
  host TEXT NOT NULL UNIQUE,
  added_at INTEGER NOT NULL,
  last_hit_at INTEGER
) STRICT;

CREATE TABLE names (
  id INTEGER PRIMARY KEY,
  value TEXT NOT NULL UNIQUE
) STRICT;

CREATE TABLE titles (
  site_id INTEGER NOT NULL,
  page_id INTEGER NOT NULL,
  title TEXT NOT NULL,
  PRIMARY KEY (site_id, page_id)
) STRICT, WITHOUT ROWID;

CREATE TABLE hour_counters (
  site_id INTEGER NOT NULL,
  dimension INTEGER NOT NULL,
  hour INTEGER NOT NULL,
  name_id INTEGER NOT NULL,
  page_views INTEGER NOT NULL,
  visits INTEGER NOT NULL,
  PRIMARY KEY (site_id, dimension, hour, name_id)
) STRICT, WITHOUT ROWID;

CREATE TABLE day_counters (
  site_id INTEGER NOT NULL,
  dimension INTEGER NOT NULL,
  day INTEGER NOT NULL,
  name_id INTEGER NOT NULL,
  page_views INTEGER NOT NULL,
  visits INTEGER NOT NULL,
  PRIMARY KEY (site_id, dimension, day, name_id)
) STRICT, WITHOUT ROWID;

CREATE TABLE day_zone (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  zone TEXT NOT NULL
) STRICT;

CREATE TABLE salt (
  day INTEGER PRIMARY KEY,
  value BLOB NOT NULL
) STRICT;

CREATE TABLE seen (
  key BLOB PRIMARY KEY
) STRICT, WITHOUT ROWID;
`;

// Page sources (R410 to R412): what a page's readers came with. `kind` is the dimension's number:
// 2 referrer, 3 campaign, 7 country. The key order serves a page's sources. The index serves a
// source's pages over days, and holds the figures so that no row is looked up apart.
// `marks` keeps what the owner wrote about a day (R420): a calendar day as they picked it, which a
// change of time zone does not move.
// `push_key` holds the key messages are signed with and `devices` what is needed to reach each device
// (R459, R459f): `id` is a digest of the id the device keeps, `*_since` when a kind was switched on
// (null: off) and `last_send` what became of the last message. Both stay out of a backup (R459a).
// `alerts` keeps what was raised with its text until it can be neither sent nor raised again (R455,
// R456): `site_id` is 0 for the weekly summary and `tag` is random. `alert_sends` says which devices
// one is done for. Both stay out of a backup too: without the devices they serve nothing.
// `pair_start` keeps the instant counting began, not a day: the zone days are cut in can change.
// Version 2 is not released yet: until 2.3.0, a table that release needs is added here.
const SCHEMA_2 = `
CREATE TABLE hour_pairs (
  site_id INTEGER NOT NULL,
  kind INTEGER NOT NULL,
  hour INTEGER NOT NULL,
  page_id INTEGER NOT NULL,
  name_id INTEGER NOT NULL,
  page_views INTEGER NOT NULL,
  visits INTEGER NOT NULL,
  PRIMARY KEY (site_id, kind, hour, page_id, name_id)
) STRICT, WITHOUT ROWID;

CREATE TABLE day_pairs (
  site_id INTEGER NOT NULL,
  kind INTEGER NOT NULL,
  day INTEGER NOT NULL,
  page_id INTEGER NOT NULL,
  name_id INTEGER NOT NULL,
  page_views INTEGER NOT NULL,
  visits INTEGER NOT NULL,
  PRIMARY KEY (site_id, kind, day, page_id, name_id)
) STRICT, WITHOUT ROWID;

CREATE INDEX day_pairs_by_name
  ON day_pairs (site_id, kind, name_id, day, page_id, page_views, visits);

CREATE TABLE pair_start (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  began_at INTEGER NOT NULL
) STRICT;

CREATE TABLE marks (
  site_id INTEGER NOT NULL,
  day INTEGER NOT NULL,
  text TEXT NOT NULL,
  PRIMARY KEY (site_id, day)
) STRICT, WITHOUT ROWID;

CREATE TABLE push_key (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  value TEXT NOT NULL
) STRICT;

CREATE TABLE devices (
  id TEXT PRIMARY KEY,
  endpoint TEXT NOT NULL UNIQUE,
  p256dh TEXT NOT NULL,
  auth TEXT NOT NULL,
  origin TEXT NOT NULL,
  added_at INTEGER NOT NULL,
  weekly_since INTEGER,
  busy_since INTEGER,
  last_send TEXT CHECK (last_send IN ('taken', 'refused', 'unanswered'))
) STRICT, WITHOUT ROWID;

CREATE TABLE alerts (
  tag TEXT PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('weekly', 'busy')),
  site_id INTEGER NOT NULL,
  day INTEGER NOT NULL,
  raised_at INTEGER NOT NULL,
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  path TEXT NOT NULL,
  UNIQUE (kind, site_id, day)
) STRICT, WITHOUT ROWID;

CREATE TABLE alert_sends (
  tag TEXT NOT NULL,
  device_id TEXT NOT NULL,
  PRIMARY KEY (tag, device_id)
) STRICT, WITHOUT ROWID;
`;

export const MIGRATIONS: readonly Migration[] = [
  { version: 1, up: (db) => db.run(SCHEMA_1) },
  {
    version: 2,
    up: (db, now) => {
      db.run(SCHEMA_2);
      db.run("INSERT INTO pair_start (id, began_at) VALUES (1, ?)", [now]);
    },
  },
];

export function schemaVersion(db: Database): number {
  const row = db.query("PRAGMA user_version").get() as { user_version: number };
  return row.user_version;
}

/**
 * Brings the store to the last migration, all pending steps in one transaction. A store
 * from a newer version is refused with V103 and left untouched.
 */
export function migrate(
  db: Database,
  migrations: readonly Migration[] = MIGRATIONS,
  now: number = Date.now(),
): number {
  migrations.forEach((m, i) => {
    if (m.version !== i + 1) throw new Error("migrations must be numbered 1, 2, 3 and so on");
  });
  const latest = migrations.length;
  const current = schemaVersion(db);
  if (current > latest) {
    throw new StoreError(STORE_NEWER, "the store was written by a newer version of the program");
  }
  if (current === latest) return latest;
  db.transaction(() => {
    for (const m of migrations.slice(current)) m.up(db, now);
    db.run(`PRAGMA user_version = ${latest}`);
  })();
  return latest;
}
