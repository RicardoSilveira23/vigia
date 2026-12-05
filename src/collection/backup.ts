import { Database } from "bun:sqlite";
import {
  closeSync,
  existsSync,
  linkSync,
  openSync,
  realpathSync,
  renameSync,
  statSync,
  unlinkSync,
} from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { errorLine } from "../errors/catalogue";
import { STORE_FILE } from "./store";

export type BackupResult = { readonly ok: true } | { readonly ok: false; readonly error: string };

export interface BackupOptions {
  /** Replace an existing target. Without it an existing target is left untouched. */
  readonly force: boolean;
}

/** Seam for the one file-system call that is not available everywhere (hard links). */
export interface BackupFs {
  readonly link: (existing: string, created: string) => void;
}

const SYSTEM_FS: BackupFs = { link: linkSync };

const STORE_READ_CODES = new Set([
  "SQLITE_BUSY",
  "SQLITE_LOCKED",
  "SQLITE_NOTADB",
  "SQLITE_CORRUPT",
]);

/** Removes a temporary copy and the rollback journal SQLite may keep beside it. */
export function removeTempFiles(temp: string): void {
  for (const path of [temp, `${temp}-journal`]) {
    try {
      unlinkSync(path);
    } catch {
      // Not written, or already gone.
    }
  }
}

function samePath(a: string, b: string): boolean {
  return process.platform === "win32" ? a.toLowerCase() === b.toLowerCase() : a === b;
}

/**
 * Writes a consistent copy of the store to `target` (R23).
 *
 * Method: `VACUUM INTO ?`. SQLite runs it inside one read transaction on the source, so the copy
 * is a consistent snapshot even while the collector commits. A collector commit that meets that
 * read lock waits briefly (the store sets a busy timeout) rather than failing. Bun 1.4.5 has no
 * binding for the backup API, and a plain file copy of a live database can be torn, so it is not
 * used. The target path is bound as a parameter, never spliced into the SQL.
 *
 * The copy goes to a temporary file (random name) in the target's directory first. It is then
 * moved into place (`--force`: rename over the target; otherwise a hard link, which fails if the
 * target appeared meanwhile, or, where hard links are unavailable, an exclusive create followed
 * by a rename). A failed backup leaves no file at the target; on SIGINT or SIGTERM the temporary
 * files are removed, but a process killed outright can leave its `.tmp` file beside the target.
 *
 * This reads the store only: it does not run migrations and does not start anything else.
 */
export function backupStore(
  dataDir: string,
  target: string,
  options: BackupOptions,
  fs: BackupFs = SYSTEM_FS,
): BackupResult {
  if (target === "" || target.includes("\0")) {
    return { ok: false, error: errorLine("V110", "target path: is empty or invalid") };
  }
  const targetPath = resolve(target);
  const directory = dirname(targetPath);
  try {
    if (!statSync(directory).isDirectory()) throw new Error("not a directory");
  } catch {
    return { ok: false, error: errorLine("V110", "target path: the directory does not exist") };
  }
  const sourcePath = join(dataDir, STORE_FILE);
  const resolvedTarget = join(realpathSync(directory), basename(targetPath));
  let resolvedSource = resolve(sourcePath);
  try {
    resolvedSource = realpathSync(sourcePath);
  } catch {
    // Missing store: reported below.
  }
  for (const suffix of ["", "-journal", "-wal", "-shm"]) {
    if (
      samePath(resolvedTarget, `${resolvedSource}${suffix}`) ||
      samePath(targetPath, `${resolve(sourcePath)}${suffix}`)
    ) {
      return { ok: false, error: errorLine("V111", "target path: is the data store itself") };
    }
  }
  try {
    if (statSync(targetPath).isDirectory()) {
      return { ok: false, error: errorLine("V110", "target path: is a directory") };
    }
  } catch {
    // Does not exist: fine.
  }
  if (existsSync(targetPath) && !options.force) {
    return { ok: false, error: errorLine("V112", "target path: the file exists") };
  }
  if (!existsSync(sourcePath)) {
    return { ok: false, error: errorLine("V113", "VIGIA_DATA: the data store does not exist") };
  }

  const temp = join(directory, `.${basename(targetPath)}.${crypto.randomUUID()}.tmp`);
  const onSignal = (): void => {
    removeTempFiles(temp);
    process.exit(1);
  };
  process.on("SIGINT", onSignal);
  process.on("SIGTERM", onSignal);
  let source: Database | undefined;
  try {
    try {
      source = new Database(sourcePath, { readonly: true });
      // The collector may hold a lock briefly while it commits.
      source.exec("PRAGMA busy_timeout = 5000");
      source.query("SELECT count(*) FROM sqlite_master").get();
    } catch {
      return {
        ok: false,
        error: errorLine("V114", "VIGIA_DATA: the data store could not be read"),
      };
    }
    try {
      source.query("VACUUM INTO ?").run(temp);
    } catch (error) {
      const code = (error as { code?: string }).code ?? "";
      return {
        ok: false,
        error: STORE_READ_CODES.has(code)
          ? errorLine("V114", "VIGIA_DATA: the data store could not be read")
          : errorLine("V115", "target path: the backup could not be written"),
      };
    }
    source.close();
    source = undefined;
    try {
      moveIntoPlace(temp, targetPath, options.force, fs);
    } catch (error) {
      const exists = (error as { code?: string }).code === "EEXIST";
      return {
        ok: false,
        error: exists
          ? errorLine("V112", "target path: the file exists")
          : errorLine("V115", "target path: the backup could not be written"),
      };
    }
    return { ok: true };
  } finally {
    process.off("SIGINT", onSignal);
    process.off("SIGTERM", onSignal);
    source?.close();
    removeTempFiles(temp);
  }
}

function moveIntoPlace(temp: string, target: string, force: boolean, fs: BackupFs): void {
  if (force) {
    renameSync(temp, target);
    return;
  }
  try {
    fs.link(temp, target);
    unlinkSync(temp);
    return;
  } catch (error) {
    if ((error as { code?: string }).code === "EEXIST") throw error;
  }
  // No hard links here (FAT, exFAT, some shares): reserve the name, then rename over it.
  closeSync(openSync(target, "wx"));
  try {
    renameSync(temp, target);
  } catch (error) {
    try {
      unlinkSync(target);
    } catch {
      // Keep the original error.
    }
    throw error;
  }
}
