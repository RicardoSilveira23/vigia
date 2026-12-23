import { Database } from "bun:sqlite";
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
  chmodSync,
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  type CountedHit,
  openStore,
  STORE_NEWER,
  type Store,
  StoreError,
  withPairs,
} from "./index";
import { MIGRATIONS, type Migration, migrate, schemaVersion } from "./migrations";

let dir: string;
let file: string;
const open: Store[] = [];

function openAt(timeZone?: string): Store {
  const store = openStore(file, timeZone === undefined ? {} : { timeZone });
  open.push(store);
  return store;
}

function closeAll(): void {
  for (const store of open.splice(0)) {
    try {
      store.close();
    } catch {
      // already closed
    }
  }
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "vigia-store-"));
  file = join(dir, "vigia.db");
});

afterEach(() => {
  closeAll();
  rmSync(dir, { recursive: true, force: true });
});

const T0 = Date.UTC(2026, 5, 1, 10, 15);

function hit(siteId: number, extra: Partial<CountedHit> = {}): CountedHit {
  return withPairs({
    siteId,
    at: T0,
    page: "/",
    referrer: "",
    campaign: "",
    browser: "Firefox",
    system: "Linux",
    size: "Laptop",
    country: "PT",
    siteVisit: true,
    pageVisit: true,
    ...extra,
  });
}

function raw(run: (db: Database) => void): void {
  const db = new Database(file);
  try {
    run(db);
  } finally {
    db.close();
  }
}

describe("migrations", () => {
  test("R32: an empty file is migrated to the last version and reopens unchanged", () => {
    const store = openAt();
    const site = store.addSite("example.com", T0);
    store.applyBatch({ hits: [hit(site.id)] });
    store.close();

    const again = openAt();
    expect(again.sites().map((s) => s.host)).toEqual(["example.com"]);
    expect(again.days({ siteId: site.id, from: "2026-06-01", to: "2026-06-01" })).toEqual([
      { day: "2026-06-01", pageViews: 1, visits: 1 },
    ]);
    again.close();
    raw((db) => expect(schemaVersion(db)).toBe(MIGRATIONS.length));
  });

  test("R32: a store from a newer version stops the start with V103 and is left as it was", () => {
    openAt().close();
    raw((db) => db.run(`PRAGMA user_version = ${MIGRATIONS.length + 1}`));

    let caught: unknown;
    try {
      openAt();
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(StoreError);
    expect((caught as StoreError).code).toBe(STORE_NEWER);
    expect((caught as StoreError).message).not.toContain(dir);
    raw((db) => expect(schemaVersion(db)).toBe(MIGRATIONS.length + 1));
  });

  test("R32: pending migrations run in one transaction; a failing step leaves the store untouched", () => {
    const failing: Migration[] = [
      { version: 1, up: (db) => db.run("CREATE TABLE one (x INTEGER)") },
      {
        version: 2,
        up: () => {
          throw new Error("step failed");
        },
      },
    ];
    raw((db) => {
      expect(() => migrate(db, failing)).toThrow("step failed");
      expect(schemaVersion(db)).toBe(0);
      expect(db.query("SELECT name FROM sqlite_master WHERE name = 'one'").get()).toBeNull();
    });
  });

  test("R32: migrations are forward-only, from the stored version on", () => {
    const ran: number[] = [];
    const steps: Migration[] = [1, 2, 3].map((version) => ({
      version,
      up: () => {
        ran.push(version);
      },
    }));
    raw((db) => {
      migrate(db, steps.slice(0, 1));
      migrate(db, steps);
      migrate(db, steps);
      expect(ran).toEqual([1, 2, 3]);
      expect(schemaVersion(db)).toBe(3);
    });
  });

  test("R32: migrations must be numbered from 1 without gaps", () => {
    raw((db) => {
      expect(() => migrate(db, [{ version: 2, up: () => {} }])).toThrow();
      expect(schemaVersion(db)).toBe(0);
    });
  });
});

describe("what the store holds", () => {
  test("R30: only sites, names, titles, hourly and day counters and pairs, when pairs began, marks, devices, the push key, alerts and their sends, the day zone, salt and seen keys", () => {
    openAt().close();
    raw((db) => {
      const tables = db
        .query("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name")
        .all() as { name: string }[];
      expect(tables.map((t) => t.name)).toEqual([
        "alert_sends",
        "alerts",
        "day_counters",
        "day_pairs",
        "day_zone",
        "devices",
        "hour_counters",
        "hour_pairs",
        "marks",
        "names",
        "pair_start",
        "push_key",
        "salt",
        "seen",
        "sites",
        "titles",
      ]);
      const indexes = db
        .query("SELECT name FROM sqlite_master WHERE type = 'index' AND sql IS NOT NULL")
        .all();
      expect(indexes).toEqual([{ name: "day_pairs_by_name" }]);
      const journal = db.query("PRAGMA journal_mode").get() as { journal_mode: string };
      expect(journal.journal_mode).toBe("wal");
    });
  });

  test("R30: hits become counters, never rows per hit", () => {
    const store = openAt();
    const site = store.addSite("example.com", T0);
    const rowsAfter = (n: number) => {
      store.applyBatch({ hits: Array.from({ length: n }, () => hit(site.id)) });
      let count = 0;
      raw((db) => {
        const row = db.query("SELECT count(*) AS n FROM hour_counters").get() as { n: number };
        count = row.n;
      });
      return count;
    };
    expect(rowsAfter(1)).toBe(8);
    expect(rowsAfter(50)).toBe(8);
    expect(store.hours({ siteId: site.id, from: T0, to: T0 })).toEqual([
      { hour: Date.UTC(2026, 5, 1, 10), pageViews: 51, visits: 51 },
    ]);
  });

  test("R31: page views add to every dimension; page visits to the page, site visits elsewhere", () => {
    const store = openAt();
    const site = store.addSite("example.com", T0);
    store.applyBatch({
      hits: [
        hit(site.id, { page: "/a", referrer: "Google" }),
        hit(site.id, { page: "/b", siteVisit: false, pageVisit: true }),
        hit(site.id, { page: "/b", siteVisit: false, pageVisit: false }),
      ],
    });
    const range = { siteId: site.id, from: T0, to: T0 };
    expect(store.hours(range)).toEqual([
      { hour: Date.UTC(2026, 5, 1, 10), pageViews: 3, visits: 1 },
    ]);
    expect(store.hourBreakdown(range, "page")).toEqual([
      { name: "/a", pageViews: 1, visits: 1 },
      { name: "/b", pageViews: 2, visits: 1 },
    ]);
    expect(store.hourBreakdown(range, "referrer")).toEqual([
      { name: "", pageViews: 2, visits: 0 },
      { name: "Google", pageViews: 1, visits: 1 },
    ]);
    expect(store.hours(range, { dimension: "page", name: "/b" })).toEqual([
      { hour: Date.UTC(2026, 5, 1, 10), pageViews: 2, visits: 1 },
    ]);
    expect(store.hours(range, { dimension: "page", name: "/never" })).toEqual([]);
  });

  test("R16a: a page's title is stored once per site and page, replaced, and removed when empty", () => {
    const store = openAt();
    const a = store.addSite("a.example.com", T0);
    const b = store.addSite("b.example.com", T0);
    store.applyBatch({
      hits: [],
      titles: [
        { siteId: a.id, page: "/", title: "Home A" },
        { siteId: b.id, page: "/", title: "Home B" },
      ],
    });
    store.applyBatch({ hits: [], titles: [{ siteId: a.id, page: "/", title: "Start" }] });
    expect(store.titles(a.id)).toEqual(new Map([["/", "Start"]]));
    expect(store.titles(b.id)).toEqual(new Map([["/", "Home B"]]));
    store.applyBatch({ hits: [], titles: [{ siteId: b.id, page: "/", title: "" }] });
    expect(store.titles(b.id).size).toBe(0);
  });

  test("R424: a site's marks are kept by a restart and go with the site, and no other's go", () => {
    const store = openAt();
    const gone = store.addSite("gone.example.com", T0);
    const kept = store.addSite("kept.example.com", T0);
    store.setMark(gone.id, { day: "2026-06-01", text: "Old" });
    store.setMark(gone.id, { day: "2026-06-01", text: "Gone" });
    store.setMark(kept.id, { day: "2026-06-01", text: "Kept" });
    store.setMark(kept.id, { day: "2026-06-03", text: "Newer" });
    // Not listed: nothing is written that no site would take along.
    store.setMark(99, { day: "2026-06-01", text: "Nobody's" });
    expect(store.marks(gone.id)).toEqual([{ day: "2026-06-01", text: "Gone" }]);
    expect(store.marks(99)).toEqual([]);
    store.close();

    const again = openAt();
    expect(again.removeSite(gone.id)).toBe(true);
    expect(again.marks(gone.id)).toEqual([]);
    expect(again.marks(kept.id)).toEqual([
      { day: "2026-06-03", text: "Newer" },
      { day: "2026-06-01", text: "Kept" },
    ]);
    expect(again.removeMark(kept.id, "2026-06-02")).toBe(false);
    expect(again.removeMark(kept.id, "2026-06-03")).toBe(true);
    expect(again.marks(kept.id)).toHaveLength(1);
  });

  test("R30: a batch that fails writes nothing, and the next batch still counts", () => {
    const store = openAt();
    const site = store.addSite("example.com", T0);
    const bad = "not bytes" as unknown as Uint8Array;
    expect(() =>
      store.applyBatch({ hits: [hit(site.id, { page: "/new" })], seen: [bad] }),
    ).toThrow();
    const day = { siteId: site.id, from: "2026-06-01", to: "2026-06-01" };
    expect(store.days(day)).toEqual([]);
    expect(store.sites()[0]?.lastHitAt).toBeNull();

    store.applyBatch({ hits: [hit(site.id, { page: "/new" })] });
    expect(store.dayBreakdown(day, "page")).toEqual([{ name: "/new", pageViews: 1, visits: 1 }]);
  });

  test("R30: the day's salt and seen keys go when the next day starts", () => {
    const store = openAt();
    const site = store.addSite("example.com", T0);
    const salt = new Uint8Array(32).fill(7);
    const key = new Uint8Array([1, 2, 3]);
    store.startDay("2026-06-01", salt);
    store.applyBatch({ hits: [hit(site.id)], seen: [key] });
    expect(store.daySalt("2026-06-01")).toEqual(salt);
    expect(store.isSeen(key)).toBe(true);

    store.startDay("2026-06-02", new Uint8Array(32).fill(9));
    expect(store.daySalt("2026-06-01")).toBeNull();
    expect(store.isSeen(key)).toBe(false);
    expect(store.days({ siteId: site.id, from: "2026-06-01", to: "2026-06-01" })).toHaveLength(1);
  });

  test("I1: after the next day starts no byte of the old salt or keys is left in the files", () => {
    const store = openAt();
    const site = store.addSite("example.com", T0);
    const salt = crypto.getRandomValues(new Uint8Array(32));
    const keys = Array.from({ length: 20 }, () => crypto.getRandomValues(new Uint8Array(32)));
    store.startDay("2026-06-01", salt);
    for (const key of keys) store.applyBatch({ hits: [hit(site.id)], seen: [key] });
    store.startDay("2026-06-02", new Uint8Array(32).fill(9));

    const files = readdirSync(dir).map((name) => Buffer.from(readFileSync(join(dir, name))));
    for (const bytes of files) {
      expect(bytes.indexOf(Buffer.from(salt))).toBe(-1);
      for (const key of keys) expect(bytes.indexOf(Buffer.from(key))).toBe(-1);
    }
  });

  test("I1: a reader still on the log delays the day's checkpoint, which a later call finishes", () => {
    const store = openAt();
    const site = store.addSite("example.com", T0);
    const salt = crypto.getRandomValues(new Uint8Array(32));
    store.startDay("2026-06-01", salt);
    store.applyBatch({ hits: [hit(site.id)], seen: [crypto.getRandomValues(new Uint8Array(32))] });

    const reader = new Database(file);
    try {
      reader.run("BEGIN");
      reader.query("SELECT count(*) FROM salt").get();
      const started = performance.now();
      store.startDay("2026-06-02", new Uint8Array(32).fill(9));
      // The busy reader is not waited for.
      expect(performance.now() - started).toBeLessThan(1000);
      expect(statSync(`${file}-wal`).size).toBeGreaterThan(0);
      expect(store.checkpoint()).toBe(false);
      reader.run("COMMIT");
    } finally {
      reader.close();
    }

    expect(store.checkpoint()).toBe(true);
    expect(statSync(`${file}-wal`).size).toBe(0);
    for (const name of readdirSync(dir)) {
      expect(Buffer.from(readFileSync(join(dir, name))).indexOf(Buffer.from(salt))).toBe(-1);
    }
    expect(store.checkpoint()).toBe(true);
  });

  // File modes do not apply on Windows.
  test.skipIf(process.platform === "win32")(
    "R30: a new store file is readable and writable by its owner only",
    () => {
      const store = openAt();
      store.addSite("example.com", T0);
      for (const name of readdirSync(dir)) {
        expect(statSync(join(dir, name)).mode & 0o777).toBe(0o600);
      }
    },
  );

  test.skipIf(process.platform === "win32")(
    "R30: opening an existing store keeps its file mode",
    () => {
      openAt().close();
      chmodSync(file, 0o640);
      openAt().addSite("example.com", T0);
      expect(statSync(file).mode & 0o777).toBe(0o640);
    },
  );

  test("I1: a checkpoint held up before a restart is finished after it", () => {
    const store = openAt();
    const site = store.addSite("example.com", T0);
    const salt = crypto.getRandomValues(new Uint8Array(32));
    store.startDay("2026-06-01", salt);
    store.applyBatch({ hits: [hit(site.id)], seen: [crypto.getRandomValues(new Uint8Array(32))] });

    // The reader stays connected, so closing the store does not empty the log either.
    const reader = new Database(file);
    try {
      reader.run("BEGIN");
      reader.query("SELECT count(*) FROM salt").get();
      store.startDay("2026-06-02", new Uint8Array(32).fill(9));
      store.close();
      reader.run("COMMIT");
      const inFiles = () =>
        readdirSync(dir).some(
          (name) => Buffer.from(readFileSync(join(dir, name))).indexOf(Buffer.from(salt)) !== -1,
        );
      expect(inFiles()).toBe(true);

      const reopened = openAt();
      expect(reopened.checkpoint()).toBe(true);
      expect(inFiles()).toBe(false);
      expect(reopened.daySalt("2026-06-02")).toEqual(new Uint8Array(32).fill(9));
    } finally {
      reader.close();
    }
  });

  // Making a symbolic link needs extra rights on Windows.
  test.skipIf(process.platform === "win32")(
    "R30: a symbolic link at the store path stops the start with V100, naming no path",
    () => {
      const target = join(dir, "elsewhere.db");
      symlinkSync(target, file);
      const missing = (() => {
        try {
          openStore(file);
        } catch (error) {
          return error;
        }
      })();
      expect(missing).toBeInstanceOf(StoreError);
      expect((missing as StoreError).code).toBe("V100");
      expect((missing as StoreError).message).not.toContain(dir);
      expect(existsSync(target)).toBe(false);

      writeFileSync(target, "");
      expect(() => openStore(file)).toThrow(StoreError);
      expect(readFileSync(target).byteLength).toBe(0);
    },
  );

  test("R56: the site keeps the time of its last counted hit", () => {
    const store = openAt();
    const site = store.addSite("example.com", T0);
    expect(store.sites()[0]?.lastHitAt).toBeNull();
    store.applyBatch({ hits: [hit(site.id, { at: T0 + 5000 }), hit(site.id, { at: T0 + 1000 })] });
    store.applyBatch({ hits: [hit(site.id, { at: T0 + 2000 })] });
    expect(store.sites()[0]?.lastHitAt).toBe(T0 + 5000);
  });

  test("R49: a host already listed fails with V104", () => {
    const store = openAt();
    store.addSite("example.com", T0);
    expect(() => store.addSite("example.com", T0)).toThrow(StoreError);
    expect(store.sites()).toHaveLength(1);
  });

  test("R24: an unknown time zone stops the start with V004", () => {
    expect(() => openAt("Nowhere/Place")).toThrow("V004");
  });
});

describe("removing a site", () => {
  test("R33: deletes its counters, titles and the names it alone used, and nothing else", () => {
    const store = openAt();
    const gone = store.addSite("gone.example.com", T0);
    const kept = store.addSite("kept.example.com", T0);
    store.applyBatch({
      hits: [hit(gone.id, { page: "/only-gone" }), hit(kept.id, { page: "/" })],
      titles: [{ siteId: gone.id, page: "/titled-only-gone", title: "T" }],
    });
    store.applyBatch({ hits: [hit(gone.id, { page: "/" })] });

    expect(store.removeSite(gone.id)).toBe(true);
    expect(store.removeSite(gone.id)).toBe(false);
    expect(store.sites().map((s) => s.host)).toEqual(["kept.example.com"]);

    const day = { from: "2026-06-01", to: "2026-06-01" };
    expect(store.days({ siteId: gone.id, ...day })).toEqual([]);
    expect(store.hours({ siteId: gone.id, from: T0, to: T0 })).toEqual([]);
    expect(store.titles(gone.id).size).toBe(0);
    expect(store.dayBreakdown({ siteId: kept.id, ...day }, "page")).toEqual([
      { name: "/", pageViews: 1, visits: 1 },
    ]);
    raw((db) => {
      const names = db.query("SELECT value FROM names ORDER BY value").all() as {
        value: string;
      }[];
      expect(names.map((n) => n.value)).toEqual(["", "/", "Firefox", "Laptop", "Linux", "PT"]);
      const left = db
        .query("SELECT count(*) AS n FROM hour_counters WHERE site_id = ?")
        .get(gone.id) as { n: number };
      expect(left.n).toBe(0);
    });
  });

  test("R33: hits still buffered for a removed site are not counted", () => {
    const store = openAt();
    const site = store.addSite("example.com", T0);
    store.removeSite(site.id);
    store.applyBatch({
      hits: [hit(site.id)],
      titles: [{ siteId: site.id, page: "/", title: "T" }],
    });
    raw((db) => {
      const row = db.query("SELECT count(*) AS n FROM hour_counters").get() as { n: number };
      expect(row.n).toBe(0);
      expect(db.query("SELECT count(*) AS n FROM titles").get()).toEqual({ n: 0 });
    });
  });

  test("R33: starting a day, rebuilding and reopening keep every counter", () => {
    const store = openAt();
    const site = store.addSite("example.com", T0);
    store.applyBatch({ hits: [hit(site.id), hit(site.id, { at: T0 + 3_600_000 })] });
    store.startDay("2026-06-02", new Uint8Array(32));
    store.rebuildDayTotals();
    store.close();
    const again = openAt("Europe/Lisbon");
    expect(again.hours({ siteId: site.id, from: T0 - 3_600_000, to: T0 + 7_200_000 })).toHaveLength(
      2,
    );
  });
});

describe("day totals", () => {
  test("R64: the day or month totals of the pages asked for come in one read, by name then day", () => {
    const store = openAt();
    const site = store.addSite("example.com", T0);
    const other = store.addSite("other.example.com", T0);
    const day = 86_400_000;
    store.applyBatch({
      hits: [
        hit(site.id, { page: "/b" }),
        hit(site.id, { page: "/a", at: T0 + day }),
        hit(site.id, { page: "/a", at: T0 + day + 60_000, siteVisit: false, pageVisit: false }),
        hit(site.id, { page: "/a", at: T0 + 3 * day }),
        hit(other.id, { page: "/a" }),
      ],
    });
    const range = { siteId: site.id, from: "2026-06-01", to: "2026-06-02" };
    expect(store.dayNameSeries(range, "page", ["/a", "/b", "/unknown"])).toEqual([
      { name: "/a", day: "2026-06-02", pageViews: 2, visits: 1 },
      { name: "/b", day: "2026-06-01", pageViews: 1, visits: 1 },
    ]);
    // Only the names asked for.
    expect(store.dayNameSeries(range, "page", ["/b"]).map((r) => r.name)).toEqual(["/b"]);
    expect(store.dayNameSeries(range, "page", [])).toEqual([]);
    // By month: one row per name and month, keyed by its last counted day.
    const months = { siteId: site.id, from: "2026-05-01", to: "2026-07-31" };
    store.applyBatch({ hits: [hit(site.id, { page: "/a", at: T0 + 40 * day })] });
    expect(store.dayNameSeries(months, "page", ["/a", "/b"], "month")).toEqual([
      { name: "/a", day: "2026-06-04", pageViews: 3, visits: 2 },
      { name: "/a", day: "2026-07-11", pageViews: 1, visits: 1 },
      { name: "/b", day: "2026-06-01", pageViews: 1, visits: 1 },
    ]);
  });

  test("R35: days are cut in the store's time zone", () => {
    const store = openAt("America/New_York");
    const site = store.addSite("example.com", T0);
    // 03:30 UTC on 2 June is 23:30 on 1 June in New York.
    store.applyBatch({ hits: [hit(site.id, { at: Date.UTC(2026, 5, 2, 3, 30) })] });
    expect(store.days({ siteId: site.id, from: "2026-06-01", to: "2026-06-02" })).toEqual([
      { day: "2026-06-01", pageViews: 1, visits: 1 },
    ]);
  });

  test("R35: opening with another time zone rebuilds the day totals from the hours", () => {
    const store = openAt("America/New_York");
    const site = store.addSite("example.com", T0);
    store.applyBatch({ hits: [hit(site.id, { at: Date.UTC(2026, 5, 2, 3, 30) })] });
    store.close();

    const utc = openAt("UTC");
    const range = { siteId: site.id, from: "2026-06-01", to: "2026-06-02" };
    expect(utc.days(range)).toEqual([{ day: "2026-06-02", pageViews: 1, visits: 1 }]);
    expect(utc.dayBreakdown(range, "country")).toEqual([{ name: "PT", pageViews: 1, visits: 1 }]);
  });

  test("R35: a 12-month range reads one row per day, with one value's series", () => {
    const store = openAt();
    const site = store.addSite("example.com", T0);
    const day = 86_400_000;
    store.applyBatch({
      hits: [
        hit(site.id, { at: T0 }),
        hit(site.id, { at: T0 + 3_600_000, page: "/x" }),
        hit(site.id, { at: T0 + 40 * day, page: "/x" }),
      ],
    });
    const range = { siteId: site.id, from: "2025-12-01", to: "2026-11-30" };
    expect(store.days(range)).toEqual([
      { day: "2026-06-01", pageViews: 2, visits: 2 },
      { day: "2026-07-11", pageViews: 1, visits: 1 },
    ]);
    expect(store.days(range, { dimension: "page", name: "/x" })).toEqual([
      { day: "2026-06-01", pageViews: 1, visits: 1 },
      { day: "2026-07-11", pageViews: 1, visits: 1 },
    ]);
    expect(() => store.days({ ...range, from: "2026-02-30" })).toThrow(RangeError);
  });
});
