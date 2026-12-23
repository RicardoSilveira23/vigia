// R34: a consistent copy of the store, written while Vigia runs. The tables are copied inside one
// read transaction, so hits written during the copy are either all in it or all left out.
// I1: the copy carries no day salt and no seen key: their rows are never written to it, so a run
// stopped halfway leaves none behind either. A restore mid-day therefore counts a returning
// visitor once more that day.
// R459a: nor does it carry the push signing key, a device or what was raised for the devices: after a
// restore each device is turned on again, and gets nothing raised before that.
// The copy is written beside the target under a temporary name, readable by its owner only, and
// linked to the target when complete, so a failed backup never leaves a half-written file under
// the name asked for.

import { constants, Database } from "bun:sqlite";
import { closeSync, existsSync, linkSync, openSync, rmSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { STORE_BACKUP, STORE_UNREACHABLE, StoreError } from "./errors";
import { schemaVersion } from "./migrations";

/** Copies the store at `source` to `target`, which must not exist yet. */
export function backupStore(source: string, target: string): void {
  if (existsSync(target)) {
    throw new StoreError(STORE_BACKUP, "the backup file already exists");
  }
  let db: Database;
  try {
    // Read only: the backup never changes the store, and never creates one.
    db = new Database(source, { readonly: true, strict: true });
  } catch {
    throw new StoreError(STORE_UNREACHABLE, "the store could not be opened");
  }
  const partial = `${target}.partial-${process.pid}`;
  let created = false;
  try {
    if (!isStore(db)) throw new StoreError(STORE_UNREACHABLE, "the store is not a Vigia store");
    try {
      // Created here, exclusively and empty: only this run's file is ever removed below.
      closeSync(openSync(partial, "wx", 0o600));
      created = true;
      copyWithoutKeys(source, partial);
      checkCopy(partial);
      // A link, not a rename: it fails rather than replace a file that appeared meanwhile.
      linkSync(partial, target);
    } catch {
      throw new StoreError(STORE_BACKUP, "the backup could not be written");
    }
  } finally {
    db.close();
    if (created) rmSync(partial, { force: true });
  }
}

/** A SQLite file that Vigia has migrated; waits for a writer rather than failing at once. */
function isStore(db: Database): boolean {
  try {
    db.run("PRAGMA busy_timeout = 5000");
    return schemaVersion(db) > 0;
  } catch {
    return false;
  }
}

/** Tables that reach the copy empty (I1, R459a). */
const KEY_TABLES = new Set(["salt", "seen", "push_key", "devices", "alerts", "alert_sends"]);

/**
 * Copies the schema, its version and every other table's rows, all of one snapshot. SQLite's own
 * tables are left out: the schema uses none (AUTOINCREMENT or ANALYZE would add one).
 */
function copyWithoutKeys(source: string, path: string): void {
  // The URI flag lets the store be attached read only: the backup never changes it.
  const { SQLITE_OPEN_READWRITE, SQLITE_OPEN_URI } = constants;
  const copy = new Database(resolve(path), SQLITE_OPEN_READWRITE | SQLITE_OPEN_URI);
  try {
    copy.run("PRAGMA busy_timeout = 5000");
    copy.query("ATTACH DATABASE ? AS live").run(`${pathToFileURL(resolve(source)).href}?mode=ro`);
    copy.transaction(() => {
      const { user_version } = copy.query("PRAGMA live.user_version").get() as {
        user_version: number;
      };
      const parts = copy
        .query(
          `SELECT type, name, sql FROM live.sqlite_schema
           WHERE sql IS NOT NULL AND name NOT LIKE 'sqlite_%' ORDER BY type = 'table' DESC`,
        )
        .all() as { type: string; name: string; sql: string }[];
      // Indexes before rows: SQLite then copies a table with its indexes as they are. An index made
      // on a filled table is sorted in temporary files, which take room beside the copy.
      for (const { sql } of parts) copy.run(sql);
      for (const { type, name } of parts) {
        if (type === "table" && !KEY_TABLES.has(name)) {
          copy.run(`INSERT INTO main."${name}" SELECT * FROM live."${name}"`);
        }
      }
      copy.run(`PRAGMA main.user_version = ${user_version}`);
    })();
  } finally {
    copy.close();
  }
}

/** The copy opens, passes SQLite's own check and carries the schema version. */
function checkCopy(path: string): void {
  const copy = new Database(path, { readonly: true, strict: true });
  try {
    const row = copy.query("PRAGMA integrity_check").get() as { integrity_check: string };
    if (row.integrity_check !== "ok" || schemaVersion(copy) === 0) {
      throw new Error("the copy failed its check");
    }
  } finally {
    copy.close();
  }
}
