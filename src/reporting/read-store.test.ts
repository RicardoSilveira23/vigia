import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { HOUR_MS } from "../collection/window";
import { ESTIMATE_SQL, openReadDatabase, openReadStore, SERIES_SQL, TOTAL_SQL } from "./read-store";
import { type Fixture, fixture, hours, SITES } from "./test-support";

let fx: Fixture;
beforeEach(() => {
  fx = fixture();
});
afterEach(() => fx.close());

describe("read-only store", () => {
  test("R51: a write through the read connection throws and changes nothing", () => {
    const db = openReadDatabase(fx.dir);
    expect(() =>
      db.run(
        "INSERT INTO run_log (dataset, started_at, ended_at, outcome) VALUES ('x','x','x','ok')",
      ),
    ).toThrow();
    expect(() => db.exec("CREATE TABLE t (a)")).toThrow();
    db.close();
    expect(fx.store.readRunLog()).toEqual([]);
  });

  test("R51: it does not create or migrate a store that is not there", () => {
    const empty = mkdtempSync(join(tmpdir(), "vigia-empty-"));
    try {
      expect(() => openReadStore(empty)).toThrow();
    } finally {
      rmSync(empty, { recursive: true, force: true });
    }
  });

  test("R47: gaps are found per site, leading hours are not a gap, and a stopped series counts", () => {
    fx.store.writeHourly(
      [
        ...hours("example.com", "2024-01-14T00:00:00Z", "2024-01-14T10:00:00Z", [
          "2024-01-14T04:00:00Z",
        ]),
        ...hours("blog.example.com", "2024-01-14T06:00:00Z", "2024-01-15T11:00:00Z"),
      ],
      undefined,
    );
    const gaps = fx.reading.gaps("hourly_totals", fx.clock.now());
    // example.com lacks 04:00, and everything from 10:00 on the 14th to 10:00 on the 15th (due).
    expect(gaps?.unit).toBe("hour");
    expect(gaps?.shown).toEqual([
      { scope: "example.com", from: "2024-01-14T10:00:00Z", to: "2024-01-15T10:00:00Z", count: 25 },
      { scope: "example.com", from: "2024-01-14T04:00:00Z", to: "2024-01-14T04:00:00Z", count: 1 },
    ]);
    expect(gaps?.missing).toBe(26);
    expect(gaps?.ranges).toBe(2);
    expect(HOUR_MS).toBe(3_600_000);
  });

  test("R47: day series are read from the day markers, whole days only", () => {
    const day = (d: string, complete = true) => ({
      site: "example.com",
      day: d,
      total: 1,
      sampled: false,
      complete,
    });
    fx.store.writeDaily(
      "path",
      [],
      [
        day("2024-01-05"),
        day("2024-01-06", false),
        day("2024-01-07"),
        day("2024-01-08"),
        day("2024-01-12"),
      ],
      undefined,
    );
    const gaps = fx.reading.gaps("daily_paths", fx.clock.now());
    expect(gaps?.unit).toBe("day");
    expect(gaps?.shown.map((g) => [g.from, g.to, g.count])).toEqual([
      ["2024-01-13", "2024-01-13", 1],
      ["2024-01-09", "2024-01-11", 3],
      ["2024-01-06", "2024-01-06", 1],
    ]);
    // The 12th is stored and the 13th is the last day due on the 15th.
    expect(gaps?.missing).toBe(5);
    expect(gaps?.shown.at(0)).toEqual({
      scope: "example.com",
      from: "2024-01-13",
      to: "2024-01-13",
      count: 1,
    });
  });

  test("R47: a configured site with nothing stored is reported as empty, not as gapless", () => {
    fx.store.writeHourly(
      hours("example.com", "2024-01-14T00:00:00Z", "2024-01-15T11:00:00Z"),
      undefined,
    );
    const gaps = fx.reading.gaps("hourly_totals", fx.clock.now(), SITES);
    expect(gaps?.missing).toBe(0);
    expect(gaps?.empty).toEqual(["blog.example.com"]);
    expect(fx.reading.gaps("hourly_totals", fx.clock.now())?.empty).toEqual([]);
  });

  test("R47: the newest ranges are shown first, and the count of the rest is kept", () => {
    const rows = hours("example.com", "2024-01-10T00:00:00Z", "2024-01-14T04:00:00Z").filter(
      (_row, i) => i % 2 === 0,
    );
    fx.store.writeHourly(rows, undefined);
    const gaps = fx.reading.gaps("hourly_totals", fx.clock.now());
    expect(gaps?.shown.length).toBe(20);
    expect(gaps?.ranges).toBeGreaterThan(40);
    expect(gaps?.shown[0]?.to).toBe("2024-01-15T10:00:00Z");
    const froms = gaps?.shown.map((g) => g.from) ?? [];
    expect([...froms].sort().reverse()).toEqual(froms);
  });

  test("R47: a dataset with nothing stored has no gaps, and an unknown one is not checked", () => {
    expect(fx.reading.gaps("zone_daily", fx.clock.now(), ["zone"])).toEqual({
      missing: 0,
      ranges: 0,
      shown: [],
      unit: "day",
      empty: ["zone"],
    });
    expect(fx.reading.gaps("nothing", fx.clock.now())).toBeNull();
    expect(fx.reading.gaps("constructor", fx.clock.now())).toBeNull();
  });
});

describe("traffic reads", () => {
  test("R29: the series, total and estimate queries search by key and never scan a table", () => {
    const db = openReadDatabase(fx.dir);
    const params: Record<string, unknown[]> = {
      series: ["a", "2024-01-01T00:00:00Z", "2024-02-01T00:00:00Z", 10],
      total: ["a", "2024-01-01T00:00:00Z", "2024-02-01T00:00:00Z"],
      estimate: ["a", "2024-01-01", "2024-01-31"],
    };
    const sql = { series: SERIES_SQL, total: TOTAL_SQL, estimate: ESTIMATE_SQL };
    for (const [name, text] of Object.entries(sql)) {
      const plan = db.query(`EXPLAIN QUERY PLAN ${text}`).all(...(params[name] as string[])) as {
        detail: string;
      }[];
      const details = plan.map((p) => p.detail).join(" ");
      expect(details).toContain("SEARCH");
      expect(details).not.toMatch(/SCAN/);
    }
    db.close();
  });

  test("R29: the earliest hour and zone day, and the sums by bucket, come from the stored rows", () => {
    fx.store.writeHourly(
      hours("example.com", "2024-01-10T22:00:00Z", "2024-01-11T02:00:00Z"),
      undefined,
    );
    expect(fx.reading.earliestHour("example.com")).toBe("2024-01-10T22:00:00Z");
    expect(fx.reading.earliestHour("blog.example.com")).toBeNull();
    expect(fx.reading.earliestZoneDay()).toBeNull();
    const from = new Date("2024-01-10T00:00:00Z");
    const to = new Date("2024-01-12T00:00:00Z");
    expect(fx.reading.hourlySeries("example.com", from, to, 10)).toEqual([
      { key: "2024-01-10", visits: 2, pageViews: 2, requests: 2, bytes: 2, hours: 2 },
      { key: "2024-01-11", visits: 2, pageViews: 2, requests: 2, bytes: 2, hours: 2 },
    ]);
    expect(fx.reading.hourlySeries("example.com", from, to, 7)[0]?.requests).toBe(4);
    expect(fx.reading.hourlyTotal("example.com", from, to)).toEqual({
      hours: 4,
      visits: 4,
      pageViews: 4,
      requests: 4,
      bytes: 4,
    });
    expect(fx.reading.hourlyTotal("blog.example.com", from, to)).toBeNull();
  });

  test("R41: only a sampled row of an edge breakdown makes a day an estimate", () => {
    const day = (d: string, sampled: boolean) => ({
      site: "example.com",
      day: d,
      total: 1,
      sampled,
      complete: true,
    });
    fx.store.writeDaily("path", [], [day("2024-01-10", true), day("2024-01-11", false)], undefined);
    fx.store.writeDaily("browser_totals", [], [day("2024-01-12", true)], undefined);
    const days = fx.reading.estimateDays(
      "example.com",
      new Date("2024-01-09T00:00:00Z"),
      new Date("2024-01-14T00:00:00Z"),
    );
    expect(days).toEqual(["2024-01-10"]);
  });
});

describe("run history and store size", () => {
  const log = (dataset: string, endedAt: string, outcome: "ok" | "failed" = "ok") =>
    fx.store.logRun({ dataset, startedAt: endedAt, endedAt, outcome, reason: null });

  test("R47: runs since a moment come oldest first and start at the first line ended at or after it", () => {
    for (let i = 0; i < 40; i++) {
      log(
        i % 2 === 0 ? "a" : "b",
        new Date(Date.parse("2024-01-01T00:00:00Z") + i * HOUR_MS).toISOString(),
      );
    }
    const found = fx.reading.runsSince("2024-01-02T00:00:00.000Z");
    expect(found.length).toBe(16);
    expect(found[0]?.endedAt).toBe("2024-01-02T00:00:00.000Z");
    expect(found.at(-1)?.endedAt).toBe("2024-01-02T15:00:00.000Z");
    expect(fx.reading.runsSince("2024-02-01T00:00:00Z")).toEqual([]);
    expect(fx.reading.runsSince("2020-01-01T00:00:00Z").length).toBe(40);
  });

  test("R47: an empty run log gives no runs", () => {
    expect(fx.reading.runsSince("2020-01-01T00:00:00Z")).toEqual([]);
  });

  test("R51: reading the runs changes nothing in the run log", () => {
    log("a", "2024-01-01T00:00:00.000Z");
    fx.reading.runsSince("2020-01-01T00:00:00Z");
    expect(fx.store.readRunLog().length).toBe(1);
  });

  test("R47: the store size is that of the store file", () => {
    expect(fx.reading.storeSize()).toBe(statSync(join(fx.dir, "vigia.sqlite")).size);
    expect(fx.reading.storeSize()).toBeGreaterThan(0);
  });
});
