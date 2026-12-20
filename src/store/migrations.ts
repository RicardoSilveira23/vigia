// Schema changes, numbered from 1 and forward-only. The version lives in `PRAGMA user_version`.

import type { Database } from "bun:sqlite";
import { STORE_NEWER, StoreError } from "./errors";

export interface Migration {
  readonly version: number;
  up(db: Database): void;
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

export const MIGRATIONS: readonly Migration[] = [{ version: 1, up: (db) => db.run(SCHEMA_1) }];

export function schemaVersion(db: Database): number {
  const row = db.query("PRAGMA user_version").get() as { user_version: number };
  return row.user_version;
}

/**
 * Brings the store to the last migration, all pending steps in one transaction. A store
 * from a newer version is refused with V103 and left untouched.
 */
export function migrate(db: Database, migrations: readonly Migration[] = MIGRATIONS): number {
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
    for (const m of migrations.slice(current)) m.up(db);
    db.run(`PRAGMA user_version = ${latest}`);
  })();
  return latest;
}
