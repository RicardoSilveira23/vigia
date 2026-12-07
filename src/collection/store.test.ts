import { Database } from "bun:sqlite";
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { MIGRATIONS, openStore, SchemaTooNewError, STORE_FILE, StoreFormatError } from "./store";

let dir = "";

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "vigia-store-"));
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

function version(path: string): number {
  const db = new Database(path, { readonly: true });
  try {
    return (db.query("PRAGMA user_version").get() as { user_version: number }).user_version;
  } finally {
    db.close();
  }
}

describe("store", () => {
  test("R22: migrations are applied in order on a new file and the version is kept", () => {
    const migrations = [
      "CREATE TABLE one (a INTEGER); PRAGMA user_version = 1;",
      "CREATE TABLE two AS SELECT * FROM one; PRAGMA user_version = 2;",
    ];
    openStore(dir, migrations).close();
    expect(version(join(dir, STORE_FILE))).toBe(2);
    // Opening again applies nothing and does not fail.
    openStore(dir, migrations).close();
    expect(version(join(dir, STORE_FILE))).toBe(2);
  });

  test("R22: the shipped migrations stamp the version they end at", () => {
    openStore(dir).close();
    expect(version(join(dir, STORE_FILE))).toBe(MIGRATIONS.length);
  });

  test("R22: a WAL-mode file with a higher schema version is refused, directory and bytes unchanged", () => {
    const path = join(dir, STORE_FILE);
    const db = new Database(path, { create: true });
    db.exec(
      "PRAGMA journal_mode = WAL; CREATE TABLE later (x INTEGER); PRAGMA user_version = 999;",
    );
    db.close();
    const names = readdirSync(dir).sort();
    const before = readFileSync(path);
    expect(() => openStore(dir)).toThrow(SchemaTooNewError);
    expect(readdirSync(dir).sort()).toEqual(names);
    expect(Buffer.compare(readFileSync(path), before)).toBe(0);
  });

  test("R22: a file that is too short or not SQLite is refused without being written", () => {
    const path = join(dir, STORE_FILE);
    for (const content of ["", "short", "x".repeat(200)]) {
      writeFileSync(path, content);
      expect(() => openStore(dir)).toThrow(StoreFormatError);
      expect(readFileSync(path, "utf8")).toBe(content);
      expect(readdirSync(dir)).toEqual([STORE_FILE]);
    }
  });

  test("R22: a file with a higher schema version is refused and left unmodified", () => {
    const path = join(dir, STORE_FILE);
    const db = new Database(path, { create: true });
    db.exec("CREATE TABLE later (x INTEGER); PRAGMA user_version = 999;");
    db.close();
    const before = readFileSync(path);
    expect(() => openStore(dir)).toThrow(SchemaTooNewError);
    expect(Buffer.compare(readFileSync(path), before)).toBe(0);
    expect(readdirSync(dir)).toEqual([STORE_FILE]);
  });

  test("R17: runs logged together read back as the same rows in order, and all or none are kept", () => {
    const store = openStore(dir);
    try {
      const at = "2024-01-15T12:00:00.000Z";
      const runs = [
        { dataset: "a", startedAt: at, endedAt: at, outcome: "ok" as const, reason: null },
        { dataset: "b", startedAt: at, endedAt: at, outcome: "failed" as const, reason: "x" },
      ];
      store.logRuns([]);
      expect(store.readRunLog()).toEqual([]);
      store.logRuns(runs);
      expect(store.readRunLog()).toEqual(runs);
      // A run the table refuses takes the runs logged with it along.
      const refused = { ...runs[0], dataset: null } as unknown as (typeof runs)[number];
      expect(() => store.logRuns([runs[1] as (typeof runs)[number], refused])).toThrow();
      expect(store.readRunLog()).toEqual(runs);
    } finally {
      store.close();
    }
  });
});

function sourceFiles(): { name: string; text: string }[] {
  const out: { name: string; text: string }[] = [];
  const walk = (folder: string): void => {
    for (const entry of readdirSync(folder, { withFileTypes: true })) {
      const path = join(folder, entry.name);
      if (entry.isDirectory()) walk(path);
      else if (entry.name.endsWith(".ts") && !entry.name.endsWith(".test.ts")) {
        out.push({ name: path, text: readFileSync(path, "utf8") });
      }
    }
  };
  walk(join(import.meta.dir, ".."));
  return out;
}

describe("source rules", () => {
  const DELETE_SQL = /\bDELETE\s+FROM\b/i;

  test("R21: a SQL DELETE appears only inside the replacement functions", () => {
    const functions = [
      "function replaceHourlyPeriod",
      "function replaceDailyPeriod",
      "function replaceSecurityPeriod",
      "function replaceBrowserTotalsPeriod",
      "function replaceBrowserVitalsPeriod",
      "function replaceWatchedPeriod",
      "function replaceZoneDailyPeriod",
    ];
    const found: string[] = [];
    for (const { name, text } of sourceFiles()) {
      let outside = text;
      for (const marker of functions) {
        const start = outside.indexOf(marker);
        if (start < 0) continue;
        const end = outside.indexOf("\n}\n", start);
        expect(DELETE_SQL.test(outside.slice(start, end))).toBe(true);
        outside = outside.slice(0, start) + outside.slice(end);
      }
      if (DELETE_SQL.test(outside)) found.push(name);
    }
    expect(found).toEqual([]);
  });

  test("R21: the scan finds a DELETE hidden in a made-up source", () => {
    expect(DELETE_SQL.test('db.run("delete from t")')).toBe(true);
  });

  const SQL_WORD = /\b(SELECT|INSERT|UPDATE|DELETE|REPLACE|CREATE|PRAGMA|ALTER|DROP)\b/;

  /** Template strings holding SQL and `${...}`, or SQL strings joined with `+`. */
  function builtSql(text: string): string[] {
    const hits: string[] = [];
    for (const m of text.matchAll(/`[^`]*`/g)) {
      if (SQL_WORD.test(m[0]) && m[0].includes("${")) hits.push(m[0]);
    }
    for (const m of text.matchAll(/(["'])(?:(?!\1).)*\1\s*\+|\+\s*(["'])(?:(?!\2).)*\2/g)) {
      if (SQL_WORD.test(m[0])) hits.push(m[0]);
    }
    return hits;
  }

  test("R26: no SQL is built by interpolation or concatenation", () => {
    for (const { name, text } of sourceFiles()) {
      expect({ name, hits: builtSql(text) }).toEqual({ name, hits: [] });
    }
  });

  test("R26: the scan rejects interpolated and concatenated SQL", () => {
    const dollar = "$";
    expect(builtSql(`db.run(\`SELECT * FROM t WHERE a = ${dollar}{a}\`)`)).toHaveLength(1);
    expect(builtSql('db.run("SELECT * FROM t WHERE a = " + a)')).toHaveLength(1);
    expect(builtSql('db.run("SELECT * FROM t WHERE a = ?", [a])')).toHaveLength(0);
  });
});

test("R22: writes nothing outside the data directory file", () => {
  writeFileSync(join(dir, "note.txt"), "x");
  openStore(dir).close();
  expect(readdirSync(dir).sort()).toEqual(["note.txt", STORE_FILE]);
});
