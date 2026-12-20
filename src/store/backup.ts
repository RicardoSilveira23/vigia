// R34: a consistent copy of the store, written while Vigia runs. SQLite's VACUUM INTO reads one
// snapshot of the file, so hits written during the copy are either all in it or all left out.
// I1: the copy carries no day salt and no seen key; they are deleted from it and the file is
// vacuumed again, so their bytes are in no page of it. A restore mid-day therefore counts a
// returning visitor once more that day.
// The copy is written beside the target under a temporary name, readable by its owner only, and
// linked to the target when complete, so a failed backup never leaves a half-written file under
// the name asked for.

import { Database } from "bun:sqlite";
import { closeSync, existsSync, linkSync, openSync, rmSync } from "node:fs";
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
      // Created here, exclusively and empty (VACUUM INTO takes an empty file): only this run's
      // file is ever removed below.
      closeSync(openSync(partial, "wx", 0o600));
      created = true;
      db.query("VACUUM INTO ?").run(partial);
      dropVisitorKeys(partial);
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

/** I1: the day salts and seen keys leave the copy, and no free page keeps their bytes. */
function dropVisitorKeys(path: string): void {
  const copy = new Database(path, { readwrite: true, create: false, strict: true });
  try {
    copy.run("PRAGMA secure_delete = ON");
    copy.run("DELETE FROM salt");
    copy.run("DELETE FROM seen");
    copy.run("VACUUM");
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
