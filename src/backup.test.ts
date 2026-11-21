import { Database } from "bun:sqlite";
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runBackup, runCommand } from "./backup-command";
import { backupStore, removeTempFiles } from "./collection/backup";
import { openStore, STORE_FILE } from "./collection/store";

const MAIN = join(import.meta.dir, "main.ts");
const WRITER = join(import.meta.dir, "collection", "backup-writer.fixture.ts");
const TOKEN_MARKER = "token-marker-do-not-print-0000";

let dir = "";
let data = "";

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "vigia-backup-"));
  data = join(dir, "data");
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

// Only VIGIA_DATA is set: the backup needs no config file and no token, and a bogus proxy
// would break any attempt to reach the network.
async function backup(args: string[], settings: Record<string, string> = { VIGIA_DATA: data }) {
  const env: Record<string, string> = { ...settings, HTTPS_PROXY: "http://127.0.0.1:1" };
  for (const key of ["PATH", "SystemRoot", "TEMP", "TMP"]) {
    const value = process.env[key];
    if (value !== undefined) env[key] = value;
  }
  const proc = Bun.spawn([process.execPath, MAIN, "backup", ...args], {
    env,
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, code] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ]);
  return { stdout, stderr, code };
}

function seed(rows: number): void {
  const store = openStore(data);
  for (let n = 0; n < rows; n++) {
    const hour = new Date(Date.UTC(2024, 0, 1) + n * 3_600_000).toISOString().replace(".000Z", "Z");
    store.writeHourly(
      [
        {
          site: "example.com",
          hour,
          requests: n,
          pageViews: 0,
          visits: 0,
          bytes: 0,
          cachedRequests: 0,
        },
      ],
      undefined,
    );
  }
  store.close();
}

function count(path: string): number {
  const db = new Database(path, { readonly: true });
  db.exec("PRAGMA busy_timeout = 5000");
  try {
    return (db.query("SELECT count(*) AS n FROM hourly_totals").get() as { n: number }).n;
  } finally {
    db.close();
  }
}

describe("backup command", () => {
  test("R23: a copy made while a loop writes passes the integrity check and holds every committed row", async () => {
    seed(1);
    const writer = Bun.spawn([process.execPath, WRITER, data], { stdout: "pipe", stderr: "pipe" });
    try {
      // Wait until the writer has committed some rows, then count what is committed right now.
      const reader = writer.stdout.getReader();
      let seen = "";
      while (!seen.includes("\n40\n") && !/\n(4\d|[5-9]\d|\d{3,})\n/.test(seen)) {
        const chunk = await reader.read();
        if (chunk.done) break;
        seen += `\n${new TextDecoder().decode(chunk.value)}`;
      }
      reader.releaseLock();
      const committed = count(join(data, STORE_FILE));
      expect(committed).toBeGreaterThanOrEqual(40);

      const target = join(dir, "copy.sqlite");
      const out = await backup([target]);
      expect(out.code).toBe(0);
      expect(out.stderr).toBe("");

      const copy = new Database(target, { readonly: true });
      try {
        expect(copy.query("PRAGMA integrity_check").get()).toEqual({ integrity_check: "ok" });
      } finally {
        copy.close();
      }
      expect(count(target)).toBeGreaterThanOrEqual(committed);

      // The writer was not stopped or blocked by the backup: it is still running and still commits.
      expect(writer.exitCode).toBeNull();
      const after = count(join(data, STORE_FILE));
      let later = after;
      for (let tries = 0; tries < 100 && later <= after; tries++) {
        await Bun.sleep(50);
        later = count(join(data, STORE_FILE));
      }
      expect(later).toBeGreaterThan(after);
      expect(writer.exitCode).toBeNull();
    } finally {
      writer.kill();
      await writer.exited;
    }
    expect(readdirSync(dir).sort()).toEqual(["copy.sqlite", "data"]);
  }, 30_000);

  test("R23: an existing target without --force exits non-zero and stays byte-identical", async () => {
    seed(3);
    const target = join(dir, "copy.sqlite");
    writeFileSync(target, "existing content");
    const out = await backup([target]);
    expect(out.code).not.toBe(0);
    expect(out.stderr).toContain("--force");
    expect(readFileSync(target, "utf8")).toBe("existing content");
    expect(readdirSync(dir).sort()).toEqual(["copy.sqlite", "data"]);
  });

  test("R23: --force replaces an existing target with a valid copy", async () => {
    seed(3);
    const target = join(dir, "copy.sqlite");
    writeFileSync(target, "existing content");
    const out = await backup([target, "--force"]);
    expect(out.code).toBe(0);
    expect(count(target)).toBe(3);
    expect(readdirSync(dir).sort()).toEqual(["copy.sqlite", "data"]);
  });

  test("R23: a missing target directory exits non-zero and creates nothing", async () => {
    seed(1);
    const out = await backup([join(dir, "nope", "copy.sqlite")]);
    expect(out.code).not.toBe(0);
    expect(out.stderr).toContain("directory");
    expect(existsSync(join(dir, "nope"))).toBe(false);
  });

  test("R23: a missing path argument exits non-zero", async () => {
    seed(1);
    const out = await backup([]);
    expect(out.code).not.toBe(0);
    expect(out.stderr).toContain("target path");
    const forceOnly = await backup(["--force"]);
    expect(forceOnly.code).not.toBe(0);
  });

  test("R23: without VIGIA_DATA or a store the command names the setting and exits non-zero", async () => {
    const target = join(dir, "copy.sqlite");
    const noSetting = await backup([target], {});
    expect(noSetting.code).not.toBe(0);
    expect(noSetting.stderr).toContain("VIGIA_DATA");
    const noStore = await backup([target]);
    expect(noStore.code).not.toBe(0);
    expect(noStore.stderr).toContain("VIGIA_DATA");
    expect(existsSync(target)).toBe(false);
  });

  test("R24: the backup needs no token or config, starts no server and prints no secret", async () => {
    seed(2);
    const target = join(dir, "copy.sqlite");
    const out = await backup([target], { VIGIA_DATA: data, VIGIA_CF_TOKEN: TOKEN_MARKER });
    expect(out.code).toBe(0);
    expect(out.stdout + out.stderr).not.toContain(TOKEN_MARKER);
    expect(out.stdout).not.toContain("listening");
    expect(count(target)).toBe(2);
    expect(readFileSync(target).includes(TOKEN_MARKER)).toBe(false);
  });

  test("R23: a target that is the store file or a file beside it is refused, with or without --force", async () => {
    seed(2);
    const store = join(data, STORE_FILE);
    const before = readFileSync(store);
    for (const path of [
      store,
      `${store}-journal`,
      `${store}-wal`,
      `${store}-shm`,
      // Windows paths are case-insensitive, so another spelling names the same file there.
      ...(process.platform === "win32" ? [store.toUpperCase()] : []),
    ]) {
      for (const args of [[path], [path, "--force"]]) {
        const out = await backup(args);
        expect(out.code).not.toBe(0);
        expect(out.stderr).toContain("data store itself");
      }
      expect(
        existsSync(path) ||
          path.endsWith("-journal") ||
          path.endsWith("-wal") ||
          path.endsWith("-shm"),
      ).toBe(true);
    }
    expect(readFileSync(store).equals(before)).toBe(true);
    expect(existsSync(`${store}-wal`)).toBe(false);
    expect(readdirSync(data)).toEqual([STORE_FILE]);
  });

  test("R23: a failed backup removes its temporary files and a leftover journal beside them", () => {
    const temp = join(dir, ".copy.tmp");
    writeFileSync(temp, "x");
    writeFileSync(`${temp}-journal`, "x");
    removeTempFiles(temp);
    expect(readdirSync(dir)).toEqual([]);
    removeTempFiles(temp);
  });

  test("R23: signal handlers are removed again once the backup returns", () => {
    seed(1);
    const before = [process.listenerCount("SIGINT"), process.listenerCount("SIGTERM")];
    expect(backupStore(data, join(dir, "copy.sqlite"), { force: false }).ok).toBe(true);
    expect([process.listenerCount("SIGINT"), process.listenerCount("SIGTERM")]).toEqual(before);
  });

  test("R23: where hard links are unavailable the copy is still created without replacing a target", () => {
    seed(2);
    const noLinks = {
      link: () => {
        throw Object.assign(new Error("no links"), { code: "EPERM" });
      },
    };
    const target = join(dir, "copy.sqlite");
    expect(backupStore(data, target, { force: false }, noLinks).ok).toBe(true);
    expect(count(target)).toBe(2);
    expect(readdirSync(dir).sort()).toEqual(["copy.sqlite", "data"]);

    // A target that appears meanwhile is still not replaced.
    const raced = {
      link: () => {
        throw Object.assign(new Error("exists"), { code: "EEXIST" });
      },
    };
    const other = join(dir, "other.sqlite");
    writeFileSync(other, "mine");
    expect(existsSync(other)).toBe(true);
    const result = backupStore(data, other, { force: false }, raced);
    expect(result.ok).toBe(false);
    expect(readFileSync(other, "utf8")).toBe("mine");
  });

  test("R23: errors tell an unreadable store, a directory target and bad arguments apart", () => {
    const messages: string[] = [];
    const io = { out: () => {}, err: (line: string) => messages.push(line) };
    mkdirSync(data, { recursive: true });
    writeFileSync(join(data, STORE_FILE), "this is not a database, just text padding".repeat(40));
    expect(runBackup([join(dir, "copy.sqlite")], { VIGIA_DATA: data }, io)).toBe(1);
    expect(messages.pop()).toContain("could not be read");
    expect(existsSync(join(dir, "copy.sqlite"))).toBe(false);
    expect(readdirSync(dir).sort()).toEqual(["data"]);

    rmSync(data, { recursive: true, force: true });
    seed(1);
    mkdirSync(join(dir, "sub"));
    expect(runBackup([join(dir, "sub")], { VIGIA_DATA: data }, io)).toBe(1);
    expect(messages.pop()).toContain("is a directory");

    expect(runBackup(["a", "b"], { VIGIA_DATA: data }, io)).toBe(2);
    expect(messages.pop()).toContain("too many arguments");
    expect(runBackup(["--forse", "a"], { VIGIA_DATA: data }, io)).toBe(2);
    expect(messages.pop()).toContain("unknown option");
    expect(runBackup([], { VIGIA_DATA: data }, io)).toBe(2);
    expect(messages.pop()).toContain("target path: is required");
  });

  test("R23: an unknown first argument exits 2 with usage and does not start the program; none starts it", () => {
    const messages: string[] = [];
    const io = { out: () => {}, err: (line: string) => messages.push(line) };
    expect(runCommand(["serve"], {}, io)).toBe(2);
    expect(runCommand(["--force"], {}, io)).toBe(2);
    expect(messages[0]).toContain("usage:");
    expect(runCommand([], {}, io)).toBeUndefined();
  });
});

describe("store locking", () => {
  test("R22: a commit waits for a reader that holds a read transaction briefly, then succeeds", async () => {
    seed(1);
    const reader = Bun.spawn(
      [
        process.execPath,
        "-e",
        `const { Database } = require("bun:sqlite");
         const db = new Database(process.argv[1], { readonly: true });
         db.exec("BEGIN"); db.query("SELECT count(*) FROM hourly_totals").get();
         console.log("locked");
         setTimeout(() => { db.exec("COMMIT"); process.exit(0); }, 700);`,
        join(data, STORE_FILE),
      ],
      { stdout: "pipe", stderr: "pipe" },
    );
    try {
      const stream = reader.stdout.getReader();
      let seen = "";
      while (!seen.includes("locked")) {
        const chunk = await stream.read();
        if (chunk.done) break;
        seen += new TextDecoder().decode(chunk.value);
      }
      stream.releaseLock();
      expect(seen).toContain("locked");
      const store = openStore(data);
      try {
        const started = Date.now();
        store.writeHourly(
          [
            {
              site: "example.com",
              hour: "2030-01-01T00:00:00Z",
              requests: 1,
              pageViews: 0,
              visits: 0,
              bytes: 0,
              cachedRequests: 0,
            },
          ],
          undefined,
        );
        expect(Date.now() - started).toBeGreaterThan(100);
      } finally {
        store.close();
      }
      expect(count(join(data, STORE_FILE))).toBe(2);
    } finally {
      reader.kill();
      await reader.exited;
    }
  });
});
