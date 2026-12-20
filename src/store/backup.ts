// R34: a consistent copy of the store, written while Vigia runs. SQLite's VACUUM INTO reads one
// snapshot of the file, so hits written during the copy are either all in it or all left out.
// The copy is written beside the target under a temporary name and linked to it when complete,
// so a failed backup never leaves a half-written file under the name asked for.

import { Database } from "bun:sqlite";
import { existsSync, linkSync, rmSync } from "node:fs";
import { STORE_BACKUP, STORE_UNREACHABLE, StoreError } from "./errors";
import { schemaVersion } from "./migrations";

/** Copies the store at `source` to `target`, which must not exist yet. */
export function backupStore(source: string, target: string): void {
  if (existsSync(target)) {
    throw new StoreError(STORE_BACKUP, "the backup file already exists");
  }
  let db: Database;
  try {
    // Never created here: a wrong VIGIA_STORE must not leave an empty store behind.
    db = new Database(source, { readwrite: true, create: false, strict: true });
  } catch {
    throw new StoreError(STORE_UNREACHABLE, "the store could not be opened");
  }
  const partial = `${target}.partial-${process.pid}`;
  try {
    if (!isStore(db)) throw new StoreError(STORE_UNREACHABLE, "the store is not a Vigia store");
    try {
      db.query("VACUUM INTO ?").run(partial);
      checkCopy(partial);
      // A link, not a rename: it fails rather than replace a file that appeared meanwhile.
      linkSync(partial, target);
    } catch {
      throw new StoreError(STORE_BACKUP, "the backup could not be written");
    }
  } finally {
    db.close();
    rmSync(partial, { force: true });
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
