// Integration: the backup command on a real store file, taken while the whole process counts.

import { Database } from "bun:sqlite";
import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runBackup } from "./backup";
import { createLogger } from "./errors/logger";
import { addDevice, digestOf, subscribeKey } from "./ingest/devices";
import { type Running, start } from "./main";
import { receiver } from "./push/testing/stand-ins";
import { backupStore, type NameFigures, openStore, type Store } from "./store";

const UA =
  "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36";

let dir: string;
let storePath: string;
let running: Running | null;
let lines: string[];

function freePort(): number {
  const probe = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => new Response(null) });
  const port = probe.port ?? 0;
  probe.stop(true);
  return port;
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "vigia-backup-"));
  storePath = join(dir, "vigia.db");
  const store = openStore(storePath);
  store.addSite("example.com", 0);
  store.close();
  running = null;
  lines = [];
});

afterEach(async () => {
  await running?.stop();
  rmSync(dir, { recursive: true, force: true });
});

async function startOn(path: string): Promise<{ running: Running; ingest: number; dash: number }> {
  const ingest = freePort();
  const dash = freePort();
  const started = await start(
    {
      VIGIA_STORE: path,
      VIGIA_INGEST_ORIGIN: "https://count.example.com",
      VIGIA_INGEST_PORT: String(ingest),
      VIGIA_INGEST_HOST: "127.0.0.1",
      VIGIA_DASHBOARD_PORT: String(dash),
      // Each hit its own visitor, so the per-client limit never drops one.
      VIGIA_ADDRESS_HEADER: "x-test-address",
    },
    createLogger({ write: (l) => lines.push(l), now: () => new Date() }),
  );
  if (started === null) throw new Error(`start failed: ${lines.join(" | ")}`);
  return { running: started, ingest, dash };
}

let visitor = 0;
function hit(port: number, page: string): Promise<Response> {
  visitor += 1;
  return fetch(`http://127.0.0.1:${port}/count`, {
    method: "POST",
    headers: {
      origin: "https://example.com",
      "user-agent": UA,
      "content-type": "text/plain",
      "x-test-address": `10.0.${visitor >> 8}.${visitor & 255}`,
    },
    body: new URLSearchParams({
      p: `https://example.com${page}`,
      t: "",
      r: "",
      w: "1280",
    }).toString(),
  });
}

function today(): string {
  return new Date().toISOString().slice(0, 10);
}

/** Every page row of the one site today, and the day's totals. */
function figures(path: string): { pages: NameFigures[]; pageViews: number; visits: number } {
  const store: Store = openStore(path);
  try {
    const [site] = store.sites();
    const range = { siteId: site?.id ?? 0, from: today(), to: today() };
    const pages = store.dayBreakdown(range, "page").sort((a, b) => a.name.localeCompare(b.name));
    const [day] = store.days(range);
    return { pages, pageViews: day?.pageViews ?? 0, visits: day?.visits ?? 0 };
  } finally {
    store.close();
  }
}

/** Every row of the page sources, when they began, and the indexes. */
function pairsOf(path: string): unknown[][][] {
  const db = new Database(path, { readonly: true });
  try {
    return [
      db.query("SELECT * FROM hour_pairs").values(),
      db.query("SELECT * FROM day_pairs").values(),
      // Read from the index alone, so an index left behind the table would show.
      db
        .query(
          "SELECT name_id, day, page_id, page_views, visits FROM day_pairs INDEXED BY day_pairs_by_name ORDER BY 1, 2, 3",
        )
        .values(),
      db.query("SELECT * FROM pair_start").values(),
      db.query("SELECT name, sql FROM sqlite_schema WHERE type = 'index' ORDER BY name").values(),
    ];
  } finally {
    db.close();
  }
}

/** Every day salt and seen key the store holds. */
function visitorKeys(path: string): Uint8Array[] {
  const db = new Database(path, { readonly: true });
  try {
    const salts = db.query("SELECT value FROM salt").all() as { value: Uint8Array }[];
    const seen = db.query("SELECT key FROM seen").all() as { key: Uint8Array }[];
    return [...salts.map((r) => r.value), ...seen.map((r) => r.key)];
  } finally {
    db.close();
  }
}

describe("backup", () => {
  test("R34: a backup taken while hits are written is consistent, and Vigia starts from it", async () => {
    const first = await startOn(storePath);
    running = first.running;
    for (let i = 0; i < 20; i++) expect((await hit(first.ingest, "/before")).status).toBe(204);
    first.running.ingest.tick();

    // The real command, in its own process, while this one keeps counting and writing.
    const copyPath = join(dir, "copy.db");
    const backup = Bun.spawn([process.execPath, join(import.meta.dir, "backup.ts"), copyPath], {
      env: { ...process.env, VIGIA_STORE: storePath },
      stdout: "pipe",
      stderr: "pipe",
    });
    let exited = false;
    const done = backup.exited.then((code) => {
      exited = true;
      return code;
    });
    let during = 0;
    while (!exited && during < 50) {
      during += 1;
      expect((await hit(first.ingest, `/during-${during}`)).status).toBe(204);
      first.running.ingest.tick();
    }
    expect(await done).toBe(0);
    expect(await new Response(backup.stdout).text()).toBe("backup written\n");
    await first.running.stop();
    running = null;

    const source = figures(storePath);
    const copy = figures(copyPath);
    // Nothing written before the backup is missing; nothing is half there (I4 in the copy).
    expect(copy.pages.find((p) => p.name === "/before")).toEqual({
      name: "/before",
      pageViews: 20,
      visits: 20,
    });
    for (const page of copy.pages) expect(source.pages).toContainEqual(page);
    expect(copy.pageViews).toBe(copy.pages.reduce((sum, p) => sum + p.pageViews, 0));
    expect(copy.visits).toBe(copy.pages.reduce((sum, p) => sum + p.visits, 0));
    expect(readdirSync(dir).filter((f) => f.includes(".partial-"))).toEqual([]);

    // I1: no day salt and no seen key reaches the copy, not even in a free page.
    const secrets = visitorKeys(storePath);
    expect(secrets.length).toBeGreaterThan(1);
    expect(visitorKeys(copyPath)).toEqual([]);
    const bytes = readFileSync(copyPath);
    for (const secret of secrets) expect(bytes.includes(secret)).toBe(false);

    // Started from the copy, Vigia answers health and counts on top of what the copy holds.
    const second = await startOn(copyPath);
    running = second.running;
    const health = await fetch(`http://127.0.0.1:${second.dash}/health`);
    expect(health.status).toBe(200);
    expect(((await health.json()) as { status: string }).status).toBe("ok");
    expect((await hit(second.ingest, "/after")).status).toBe(204);
    await second.running.stop();
    running = null;

    const after = figures(copyPath);
    expect(after.pages).toEqual(
      [...copy.pages, { name: "/after", pageViews: 1, visits: 1 }].sort((a, b) =>
        a.name.localeCompare(b.name),
      ),
    );
    expect(lines.some((l) => l.includes(" error "))).toBe(false);
  });

  test("R34: a store that is not running is copied without being changed", () => {
    const before = readFileSync(storePath);
    const target = join(dir, "idle.db");
    const out: string[] = [];
    expect(
      runBackup([target], { VIGIA_STORE: storePath }, { out: (l) => out.push(l), err: () => {} }),
    ).toBe(0);
    expect(out).toEqual(["backup written"]);
    expect(readFileSync(storePath).equals(before)).toBe(true);
    expect(figures(target).pages).toEqual([]);
    // A read-only reader of a WAL store may leave its empty -wal and -shm files; nothing else.
    const left = readdirSync(dir).filter((f) => !/^vigia\.db-(wal|shm)$/.test(f));
    expect(left.sort()).toEqual(["idle.db", "vigia.db"]);
    if (existsSync(`${storePath}-wal`)) expect(readFileSync(`${storePath}-wal`).length).toBe(0);
  });

  test("R34, R416: the page sources and when they began come back from a backup, and counting goes on", async () => {
    const first = await startOn(storePath);
    running = first.running;
    for (const page of ["/a", "/b", "/a"]) await hit(first.ingest, page);
    await first.running.stop();
    running = null;
    const copyPath = join(dir, "pairs.db");
    expect(
      runBackup([copyPath], { VIGIA_STORE: storePath }, { out: () => {}, err: () => {} }),
    ).toBe(0);
    const source = pairsOf(storePath);
    expect(source[0]).toHaveLength(4);
    expect(source[2]).toHaveLength(4);
    expect(pairsOf(copyPath)).toEqual(source);

    const second = await startOn(copyPath);
    running = second.running;
    await hit(second.ingest, "/a");
    await second.running.stop();
    running = null;
    const [, days, , began] = pairsOf(copyPath);
    expect(days?.map((row) => row[5])).toEqual([3, 1, 3, 1]);
    expect(began).toEqual(source[3] as unknown[][]);
  });

  test("R34, R420: the marked days come back from a backup", () => {
    const store = openStore(storePath);
    const id = store.sites()[0]?.id ?? -1;
    store.setMark(id, { day: "2026-12-07", text: "Newsletter sent" });
    store.close();
    const target = join(dir, "marks.db");
    backupStore(storePath, target);
    const copy = openStore(target);
    expect(copy.marks(id)).toEqual([{ day: "2026-12-07", text: "Newsletter sent" }]);
    copy.close();
  });

  test("R459a: a backup holds no signing key, no device and nothing raised for one, in its rows or its bytes, and a restored store starts with none", () => {
    const at = 1_790_000_000_000;
    const { endpoint, p256dh, auth } = receiver("https://fcm.googleapis.com/fcm/send/backup-test");
    const store = openStore(storePath);
    const publicKey = subscribeKey(store);
    const key = store.signingKey() ?? "";
    const origin = "https://vigia.example.com";
    const added = addDevice(
      store,
      { endpoint, p256dh, auth, origin, kind: "weekly", replaces: null },
      at,
    );
    if (!added.ok) throw new Error(added.error);
    const title = "Busy day on example.com";
    const said = { title, body: "131 visits on Tuesday, 3 times its usual.", path: "/x" };
    store.addAlert({
      ...said,
      tag: "tag-1",
      kind: "busy",
      siteId: 1,
      day: "2026-09-21",
      raisedAt: at,
    });
    store.recordSend(digestOf(added.id), "taken", "tag-1");
    const target = join(dir, "devices.db");
    const ids = [added.id, digestOf(added.id)];
    const secrets = [key, endpoint, p256dh, auth, origin, ...ids, said.body, "tag-1"];
    // The search finds them where they are, so finding none in the copy says something.
    store.checkpoint();
    backupStore(storePath, target);
    store.close();
    const live = readFileSync(storePath);
    const copied = readFileSync(target);
    for (const secret of secrets.filter((s) => s !== added.id)) {
      expect(live.includes(secret)).toBe(true);
    }
    for (const secret of secrets) expect(copied.includes(secret)).toBe(false);
    const copy = openStore(target);
    expect(copy.signingKey()).toBeNull();
    expect(copy.devices()).toEqual([]);
    expect(copy.alerts()).toEqual([]);
    expect(subscribeKey(copy)).not.toBe(publicKey);
    copy.close();
  });

  test("R34: indexes are made before the rows, so none is sorted in temporary files", () => {
    const run = spyOn(Database.prototype, "run");
    let statements: string[];
    try {
      const io = { out: () => {}, err: () => {} };
      expect(runBackup([join(dir, "order.db")], { VIGIA_STORE: storePath }, io)).toBe(0);
      statements = run.mock.calls.map(([sql]) => String(sql));
    } finally {
      run.mockRestore();
    }
    const index = statements.findLastIndex((sql) => sql.startsWith("CREATE INDEX"));
    const rows = statements.findIndex((sql) => sql.startsWith("INSERT INTO"));
    expect(index).toBeGreaterThan(-1);
    expect(rows).toBeGreaterThan(index);
  });

  test("I1: no day salt and no seen key is on disk at any moment of a backup, so a stop leaves none", async () => {
    const salt = crypto.getRandomValues(new Uint8Array(32));
    const db = new Database(storePath);
    db.query("INSERT INTO salt (day, value) VALUES (1, ?)").run(salt);
    // Enough rows, in the table left out and in one that is copied, for the run to be watched.
    const rows = "WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 150000)";
    db.run(`${rows} INSERT INTO seen SELECT randomblob(16) FROM n`);
    db.run(`${rows} INSERT INTO names (value) SELECT '/page-' || i FROM n`);
    const [key] = db.query("SELECT key FROM seen LIMIT 1").values()[0] as [Uint8Array];
    db.close();
    const backup = Bun.spawn(
      [process.execPath, join(import.meta.dir, "backup.ts"), join(dir, "watched.db")],
      { env: { ...process.env, VIGIA_STORE: storePath }, stdout: "ignore", stderr: "ignore" },
    );
    let looks = 0;
    let found = 0;
    while (backup.exitCode === null) {
      for (const file of readdirSync(dir).filter((f) => f.startsWith("watched.db"))) {
        let bytes: Buffer;
        try {
          bytes = readFileSync(join(dir, file));
        } catch {
          continue; // gone since the folder was read
        }
        if (bytes.length > 0) looks += 1;
        if (bytes.includes(salt) || bytes.includes(key)) found += 1;
      }
      await Bun.sleep(1);
    }
    expect(backup.exitCode).toBe(0);
    expect(looks).toBeGreaterThan(0);
    expect(found).toBe(0);
  }, 30_000);

  test("R34: the command refuses to replace a file that exists", () => {
    const target = join(dir, "taken.db");
    writeFileSync(target, "keep me");
    const err: string[] = [];
    const code = runBackup(
      [target],
      { VIGIA_STORE: storePath },
      { out: () => {}, err: (l) => err.push(l) },
    );
    expect(code).toBe(1);
    expect(err[0]).toStartWith("V105 ");
    expect(err[0]).not.toContain(dir);
    expect(readFileSync(target, "utf8")).toBe("keep me");
  });

  test("R34: a missing or wrong store is V100 and no store is created", () => {
    const missing = join(dir, "missing.db");
    const notStore = join(dir, "notes.txt");
    writeFileSync(notStore, "not a database");
    for (const source of [missing, notStore]) {
      const err: string[] = [];
      const target = join(dir, "out.db");
      const code = runBackup(
        [target],
        { VIGIA_STORE: source },
        { out: () => {}, err: (l) => err.push(l) },
      );
      expect(code).toBe(1);
      expect(err[0]).toStartWith("V100 ");
      expect(err[0]).not.toContain(dir);
      expect(existsSync(target)).toBe(false);
    }
    expect(existsSync(missing)).toBe(false);
  });

  test("R60: no file, two files or no VIGIA_STORE are refused with a code", () => {
    const err: string[] = [];
    const io = { out: () => {}, err: (l: string) => err.push(l) };
    expect(runBackup([], { VIGIA_STORE: storePath }, io)).toBe(2);
    expect(runBackup(["a.db", "b.db"], { VIGIA_STORE: storePath }, io)).toBe(2);
    expect(runBackup([join(dir, "out.db")], {}, io)).toBe(1);
    expect(err.map((l) => l.slice(0, 4))).toEqual(["V400", "V400", "V001"]);
    expect(err[2]).toContain("VIGIA_STORE");
  });
});
