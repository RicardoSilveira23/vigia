// Page sources in the store: the step from version 1, what is read back from either side, when
// counting began, and what a removed site leaves.
import { Database } from "bun:sqlite";
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  type CountedHit,
  type OpenOptions,
  openStore,
  PAIR_KINDS,
  type PairNames,
  type PairSide,
  type Store,
  withPairs,
} from "./index";
import { MIGRATIONS, migrate, schemaVersion } from "./migrations";

const HOUR = 3_600_000;
const T0 = Date.UTC(2026, 5, 1, 10, 15);
const DAY = { from: "2026-06-01", to: "2026-06-01" };

let dir: string;
let file: string;
let store: Store | null;

function open(options: OpenOptions = {}): Store {
  store?.close();
  store = openStore(file, options);
  return store;
}

function raw<T>(run: (db: Database) => T): T {
  const db = new Database(file);
  try {
    return run(db);
  } finally {
    db.close();
  }
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "vigia-pairs-"));
  file = join(dir, "vigia.db");
  store = null;
});

afterEach(() => {
  store?.close();
  rmSync(dir, { recursive: true, force: true });
});

function hit(
  siteId: number,
  page: string,
  pairs: Partial<PairNames> = {},
  extra: Partial<CountedHit> = {},
): CountedHit {
  return withPairs({
    siteId,
    at: T0,
    page,
    referrer: "",
    campaign: "",
    browser: "Firefox",
    system: "Linux",
    size: "Laptop",
    country: "PT",
    siteVisit: true,
    pageVisit: true,
    ...extra,
    pairs: { referrer: "", campaign: null, country: "PT", ...pairs },
  });
}

/** A store as version 1 left it: one site, 9 views in the hour before the upgrade. */
function writeVersion1(): void {
  raw((db) => {
    db.run("PRAGMA journal_mode = WAL");
    migrate(db, MIGRATIONS.slice(0, 1));
    db.run("INSERT INTO sites VALUES (1, 'example.com', ?, ?)", [T0 - 90 * 24 * HOUR, T0]);
    db.run("INSERT INTO names VALUES (1, '/'), (2, 'Google')");
    db.run("INSERT INTO titles VALUES (1, 1, 'Home')");
    db.run("INSERT INTO day_zone VALUES (1, 'UTC')");
    const hour = Math.floor(T0 / HOUR);
    for (const [table, time] of [
      ["hour_counters", hour],
      ["day_counters", Math.floor(hour / 24)],
    ] as const) {
      db.run(`INSERT INTO ${table} VALUES (1, 0, ?1, 0, 9, 4), (1, 1, ?1, 1, 9, 4)`, [time]);
    }
  });
}

describe("the step to version 2", () => {
  test("R32: a version 1 store keeps every figure and starts counting pairs", () => {
    writeVersion1();
    const upgraded = open({ now: () => T0 });
    expect(raw(schemaVersion)).toBe(2);
    const range = { siteId: 1, ...DAY };
    expect(upgraded.sites().map((s) => [s.id, s.host, s.lastHitAt])).toEqual([
      [1, "example.com", T0],
    ]);
    expect([...upgraded.titles(1)]).toEqual([["/", "Home"]]);
    expect(upgraded.days(range)).toEqual([{ day: "2026-06-01", pageViews: 9, visits: 4 }]);
    expect(upgraded.dayBreakdown(range, "page")).toEqual([{ name: "/", pageViews: 9, visits: 4 }]);
    expect(upgraded.dayPairs(range, "referrer", { page: "/" })).toEqual([]);

    upgraded.applyBatch({ hits: [hit(1, "/", { referrer: "Google" })] });
    expect(upgraded.dayBreakdown(range, "page")).toEqual([{ name: "/", pageViews: 10, visits: 5 }]);
    expect(upgraded.dayPairs(range, "referrer", { page: "/" })).toEqual([
      { name: "Google", pageViews: 1, visits: 1 },
    ]);
  });

  test("R32: a step that fails leaves the version 1 store as it was", () => {
    writeVersion1();
    raw((db) => {
      db.run("CREATE TABLE pair_start (x INTEGER)");
      expect(() => migrate(db)).toThrow();
      expect(schemaVersion(db)).toBe(1);
      expect(db.query("SELECT 1 FROM sqlite_schema WHERE name = 'hour_pairs'").get()).toBeNull();
      expect(db.query("SELECT page_views FROM hour_counters").values()).toEqual([[9], [9]]);
    });
  });

  test("R416: the time counting began is kept by later starts", () => {
    writeVersion1();
    open({ now: () => T0 });
    const later = open({ now: () => T0 + 50 * 24 * HOUR });
    expect(later.pairsSince({ addedAt: 0 })).toBe("2026-06-02");
  });
});

describe("R416: the first day a site's pairs are complete", () => {
  const since = (began: number, timeZone: string, addedAt = 0) => {
    rmSync(file, { force: true });
    const opened = open({ now: () => began, timeZone });
    const day = opened.pairsSince({ addedAt });
    opened.close();
    store = null;
    return day;
  };

  test("R416: the day after the upgrade, or that day when it began with it", () => {
    expect(since(Date.UTC(2026, 5, 1, 10, 15), "UTC")).toBe("2026-06-02");
    expect(since(Date.UTC(2026, 5, 1, 0, 0), "UTC")).toBe("2026-06-01");
    expect(since(Date.UTC(2026, 5, 1, 0, 0, 0, 1), "UTC")).toBe("2026-06-02");
    expect(since(Date.UTC(2026, 5, 1, 23, 30), "UTC")).toBe("2026-06-02");
    expect(since(Date.UTC(2026, 5, 1, 3, 30), "America/New_York")).toBe("2026-06-01");
  });

  test("R416: in a zone half an hour off, a day is whole from its first counted hour", () => {
    // 1 June starts at 18:30 UTC; the hour from 18:00 still counts for 31 May.
    expect(since(Date.UTC(2026, 4, 31, 18, 40), "Asia/Kolkata")).toBe("2026-06-01");
    expect(since(Date.UTC(2026, 4, 31, 19, 10), "Asia/Kolkata")).toBe("2026-06-02");
  });

  test("R416: a site added once pairs were counted has them from the day it was added", () => {
    const began = Date.UTC(2026, 5, 1, 10, 15);
    expect(since(began, "UTC", began)).toBe("2026-06-01");
    expect(since(began, "UTC", began + 5 * 24 * HOUR)).toBe("2026-06-06");
    expect(since(began, "UTC", began - 1)).toBe("2026-06-02");
  });

  test("R416: a site added after midnight, before counting began in that same hour, has them from the next day", () => {
    // 00:05 and 00:10 on 1 June, in the hour that counts for 31 May.
    const added = Date.UTC(2026, 4, 31, 18, 35);
    const began = Date.UTC(2026, 4, 31, 18, 40);
    expect(since(began, "Asia/Kolkata", added)).toBe("2026-06-02");
    expect(since(began, "Asia/Kolkata", began)).toBe("2026-06-01");
    // Added before midnight, it has all of 1 June as the store counts it.
    expect(since(began, "Asia/Kolkata", Date.UTC(2026, 4, 31, 18, 29))).toBe("2026-06-01");
  });

  test("R416: another time zone moves the day, not the time counting began", () => {
    open({ now: () => Date.UTC(2026, 5, 1, 0, 0), timeZone: "UTC" });
    expect(open({ timeZone: "America/New_York" }).pairsSince({ addedAt: 0 })).toBe("2026-06-01");
    expect(open({ timeZone: "Asia/Kolkata" }).pairsSince({ addedAt: 0 })).toBe("2026-06-02");
  });
});

describe("reading and removing pairs", () => {
  test("R410: a page's names and a name's pages are summed over days and hours", () => {
    const s = open();
    const site = s.addSite("example.com", T0);
    const other = s.addSite("example.org", T0);
    s.applyBatch({
      hits: [
        hit(site.id, "/a", { referrer: "Google", campaign: "mail" }),
        hit(site.id, "/a", { referrer: "Google" }, { at: T0 + 24 * HOUR, pageVisit: false }),
        hit(site.id, "/a", { referrer: "This site" }, { at: T0 + HOUR }),
        hit(site.id, "/b", { referrer: "Google" }, { at: T0 + HOUR }),
        hit(other.id, "/a", { referrer: "Google" }),
      ],
    });
    const days = { siteId: site.id, from: "2026-06-01", to: "2026-06-02" };
    expect(s.dayPairs(days, "referrer", { page: "/a" })).toEqual([
      { name: "Google", pageViews: 2, visits: 1 },
      { name: "This site", pageViews: 1, visits: 1 },
    ]);
    expect(s.dayPairs(days, "referrer", { name: "Google" })).toEqual([
      { name: "/a", pageViews: 2, visits: 1 },
      { name: "/b", pageViews: 1, visits: 1 },
    ]);
    expect(s.dayPairs({ ...days, to: "2026-06-01" }, "referrer", { name: "Google" })).toEqual([
      { name: "/a", pageViews: 1, visits: 1 },
      { name: "/b", pageViews: 1, visits: 1 },
    ]);
    expect(s.dayPairs(days, "campaign", { page: "/a" })).toEqual([
      { name: "mail", pageViews: 1, visits: 1 },
    ]);
    const hours = { siteId: site.id, from: T0 + HOUR, to: T0 + HOUR };
    expect(s.hourPairs(hours, "referrer", { page: "/a" })).toEqual([
      { name: "This site", pageViews: 1, visits: 1 },
    ]);
    expect(s.hourPairs(hours, "referrer", { name: "Google" })).toEqual([
      { name: "/b", pageViews: 1, visits: 1 },
    ]);
    expect(s.dayPairs(days, "referrer", { page: "/never" })).toEqual([]);
    expect(s.pairsOn(site.id, "2026-06-02", "referrer")).toEqual([{ page: "/a", name: "Google" }]);
  });

  test("R414, R537: a source's pages and a page's sources, per day and per month", () => {
    const at = open();
    const site = at.addSite("example.com", T0 - 300 * 24 * HOUR);
    const other = at.addSite("example.org", T0 - 300 * 24 * HOUR);
    const on = (day: number, page: string, referrer = "Google", id = site.id) =>
      hit(id, page, { referrer }, { at: T0 - day * 24 * HOUR });
    // T0 is 1 June: day 1 is 31 May, day 31 is 1 May, day 32 is 30 April.
    at.applyBatch({
      hits: [
        on(0, "/"),
        on(1, "/"),
        on(1, "/"),
        on(31, "/"),
        on(32, "/"),
        on(1, "/docs"),
        on(1, "/other"),
        on(1, "/", "DuckDuckGo"),
        on(1, "/", "Google", other.id),
        hit(site.id, "/", { referrer: "Google" }, { at: T0 - 24 * HOUR, pageVisit: false }),
      ],
    });
    const range = { siteId: site.id, from: "2026-04-30", to: "2026-05-31" };
    const read = (by: "day" | "month", span = range, side: PairSide = { name: "Google" }) =>
      at
        .pairSeries(span, "referrer", side, by)
        .map((r) => [r.name, r.day, r.visits, r.pageViews])
        .sort((a, b) => (String(a) < String(b) ? -1 : 1));
    expect(read("day")).toEqual([
      ["/", "2026-04-30", 1, 1],
      ["/", "2026-05-01", 1, 1],
      ["/", "2026-05-31", 2, 3],
      ["/docs", "2026-05-31", 1, 1],
      ["/other", "2026-05-31", 1, 1],
    ]);
    // A month is keyed by the last day read of it.
    expect(read("month")).toEqual([
      ["/", "2026-04-30", 1, 1],
      ["/", "2026-05-31", 3, 4],
      ["/docs", "2026-05-31", 1, 1],
      ["/other", "2026-05-31", 1, 1],
    ]);
    expect(read("month", { ...range, to: "2026-05-20" })).toEqual([
      ["/", "2026-04-30", 1, 1],
      ["/", "2026-05-20", 1, 1],
    ]);
    expect(read("month", { ...range, from: "2026-05-02", to: "2026-05-30" })).toEqual([]);
    const home = { page: "/" };
    expect(read("day", { ...range, from: "2026-05-01" }, home)).toEqual([
      ["DuckDuckGo", "2026-05-31", 1, 1],
      ["Google", "2026-05-01", 1, 1],
      ["Google", "2026-05-31", 2, 3],
    ]);
    expect(read("month", { ...range, from: "2026-05-01" }, home)).toEqual([
      ["DuckDuckGo", "2026-05-31", 1, 1],
      ["Google", "2026-05-31", 3, 4],
    ]);
    for (const by of ["day", "month"] as const) {
      expect(read(by, range, { page: "/never" })).toEqual([]);
      expect(read(by, range, { name: "never" })).toEqual([]);
      expect(at.pairSeries(range, "campaign", { name: "Google" }, by)).toEqual([]);
    }
  });

  test("R418: a removed site leaves no pair and no name only it used, and nothing of others goes", () => {
    const s = open();
    const gone = s.addSite("gone.example.com", T0);
    const kept = s.addSite("kept.example.com", T0);
    // "This site" and a listed host are counted as pairs only, so no counter holds their names.
    s.applyBatch({
      hits: [
        hit(gone.id, "/gone", { referrer: "only.example.com", campaign: "c-gone", country: "ES" }),
        hit(gone.id, "/", { referrer: "This site" }),
        hit(kept.id, "/", { referrer: "This site" }),
        hit(kept.id, "/", { referrer: "gone.example.com" }),
      ],
    });
    const before = PAIR_KINDS.map((k) => s.dayPairs({ siteId: kept.id, ...DAY }, k, { page: "/" }));
    expect(s.removeSite(gone.id)).toBe(true);
    expect(
      PAIR_KINDS.map((k) => s.dayPairs({ siteId: kept.id, ...DAY }, k, { page: "/" })),
    ).toEqual(before);
    raw((db) => {
      for (const table of ["hour_pairs", "day_pairs"]) {
        expect(db.query(`SELECT DISTINCT site_id FROM ${table}`).values()).toEqual([[kept.id]]);
      }
      const names = db.query("SELECT value FROM names ORDER BY value").values().flat();
      expect(names).toEqual([
        "",
        "/",
        "Firefox",
        "Laptop",
        "Linux",
        "PT",
        "This site",
        "gone.example.com",
      ]);
    });
    s.removeSite(kept.id);
    expect(raw((db) => db.query("SELECT count(*) FROM names").values())).toEqual([[0]]);
  });

  test("R418: hits still buffered for a removed site add no pair", () => {
    const s = open();
    const site = s.addSite("example.com", T0);
    s.removeSite(site.id);
    s.applyBatch({ hits: [hit(site.id, "/")] });
    expect(raw((db) => db.query("SELECT count(*) FROM hour_pairs").values())).toEqual([[0]]);
    expect(raw((db) => db.query("SELECT count(*) FROM names").values())).toEqual([[0]]);
  });

  test("R35: another time zone cuts the days of the pairs again from the hours", () => {
    const s = open({ timeZone: "America/New_York" });
    const site = s.addSite("example.com", T0);
    s.applyBatch({ hits: [hit(site.id, "/", {}, { at: Date.UTC(2026, 5, 2, 3, 30) })] });
    expect(s.pairsOn(site.id, "2026-06-01", "country")).toHaveLength(1);
    const utc = open({ timeZone: "UTC" });
    expect(utc.pairsOn(site.id, "2026-06-01", "country")).toEqual([]);
    expect(utc.pairsOn(site.id, "2026-06-02", "country")).toEqual([{ page: "/", name: "PT" }]);
  });
});
