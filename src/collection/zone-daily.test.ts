import { Database } from "bun:sqlite";
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { FetchLike } from "./client";
import { DATASETS, runDatasets } from "./datasets";
import { FakeClock } from "./fakes";
import { groupsShape } from "./hourly";
import { openStore, STORE_FILE, type Store } from "./store";
import {
  type CloudflareOptions,
  fakeCloudflare,
  testClient,
  testConfig,
  ZONE_TODAY,
  zoneDayTotals,
} from "./test-support";
import { DAY_MS } from "./window";
import { ZONE_DAILY_DATASETS, ZONE_DAILY_QUERY, zoneDaily, zoneDailyGroup } from "./zone-daily";

const FIXTURES = join(import.meta.dir, "../../tests/fixtures/cloudflare");
const YESTERDAY = "2024-01-14";
const FIRST_OF_YEAR = "2023-01-16"; // 365 days ending on the fake clock's day

let dir = "";
let store: Store;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "vigia-zone-"));
  store = openStore(dir);
});

afterEach(() => {
  store.close();
  rmSync(dir, { recursive: true, force: true });
});

function setup(options: CloudflareOptions = {}) {
  const clock = new FakeClock();
  const config = testConfig(dir);
  const cloudflare = fakeCloudflare(options);
  const sent: { startDate?: string }[] = [];
  const spy: FetchLike = (url, init) => {
    const body = JSON.parse(String(init.body)) as {
      query: string;
      variables: { startDate?: string };
    };
    if (body.query.includes("ZoneDaily")) sent.push(body.variables);
    return cloudflare.fetch(url, init);
  };
  const client = testClient(config, clock, spy);
  return {
    run: () => runDatasets([zoneDaily], { client, store, clock, config }),
    calls: () => cloudflare.calls.filter((c) => c.operation === "ZoneDaily"),
    sent,
  };
}

function tamper(...statements: string[]): void {
  const db = new Database(join(dir, STORE_FILE));
  for (const statement of statements) db.run(statement);
  db.close();
}

function days(from: string, count: number): string[] {
  const first = Date.parse(`${from}T00:00:00Z`);
  return Array.from({ length: count }, (_, i) =>
    new Date(first + i * DAY_MS).toISOString().slice(0, 10),
  );
}

function tableCount(table: string): number {
  const db = new Database(join(dir, STORE_FILE));
  const row = db.query(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number };
  db.close();
  return row.n;
}

const rowOf = (day: string) => store.readZoneDaily().find((r) => r.day === day);

describe("registration", () => {
  test("R10: the zone series dataset is registered with the run", () => {
    expect(ZONE_DAILY_DATASETS).toEqual([zoneDaily]);
    expect(DATASETS.map((d) => d.name)).toContain("zone_daily");
  });
});

describe("the first run", () => {
  test("R10: a 365-day history stores 365 rows in the zone series and none in the per-site tables", async () => {
    const { run } = setup();
    expect(await run()).toEqual([{ dataset: "zone_daily", result: { ok: true } }]);
    const rows = store.readZoneDaily();
    expect(rows.map((r) => r.day)).toEqual(days(FIRST_OF_YEAR, 365));
    for (const r of rows) {
      const held = zoneDayTotals(r.day);
      expect([r.requests, r.pageViews, r.bytes, r.cachedRequests, r.uniques]).toEqual([
        held.requests,
        held.pageViews,
        held.bytes,
        held.cachedRequests,
        held.uniques,
      ]);
      expect(r.complete).toBe(r.day !== ZONE_TODAY);
    }
    for (const table of [
      "hourly_totals",
      "daily_breakdowns",
      "daily_days",
      "security_rules",
      "browser_totals",
      "browser_vitals",
      "watched_counts",
    ]) {
      expect(tableCount(table)).toBe(0);
    }
  });

  test("R10: a shorter reported history requests and stores only that span", async () => {
    const { run, sent } = setup({ zone: { history: 30 } });
    await run();
    expect(sent.map((v) => v.startDate)).toEqual(["2023-12-17"]);
    expect(store.readZoneDaily().map((r) => r.day)).toEqual(days("2023-12-17", 30));
  });

  test("R10, R11: the first run takes one query and so does the next", async () => {
    const { run, calls } = setup();
    await run();
    expect(calls().length).toBe(1);
    await run();
    expect(calls().length).toBe(2);
  });

  test("R10: a zone added mid-history stores rows from its first day only", async () => {
    const { run } = setup({ zone: { addedOn: "2023-12-01" } });
    expect(await run()).toEqual([{ dataset: "zone_daily", result: { ok: true } }]);
    expect(store.readZoneDaily().map((r) => r.day)).toEqual(days("2023-12-01", 46));
  });

  test("R10: a quiet day after the zone's first day is stored as zeros", async () => {
    const { run } = setup({ zone: { history: 30, silentDay: "2023-12-25" } });
    await run();
    expect(rowOf("2023-12-25")).toEqual({
      day: "2023-12-25",
      requests: 0,
      pageViews: 0,
      bytes: 0,
      cachedRequests: 0,
      uniques: 0,
      complete: true,
    });
    expect(store.readZoneDaily().length).toBe(30);
  });
});

describe("filling and replacing", () => {
  test("R12: two runs over the same data leave identical rows", async () => {
    const { run } = setup({ zone: { history: 30 } });
    await run();
    const before = store.readZoneDaily();
    await run();
    expect(store.readZoneDaily()).toEqual(before);
  });

  test("R11: days missing from the store are filled in one query", async () => {
    const { run, calls } = setup({ zone: { history: 30 } });
    await run();
    tamper("DELETE FROM zone_daily WHERE day IN ('2023-12-20', '2024-01-02')");
    const before = calls().length;
    await run();
    expect(calls().length - before).toBe(1);
    expect(store.readZoneDaily().map((r) => r.day)).toEqual(days("2023-12-17", 30));
  });

  test("R11: a day stored as not whole is fetched again", async () => {
    const { run } = setup({ zone: { history: 30 } });
    await run();
    tamper("UPDATE zone_daily SET complete = 0, requests = 777 WHERE day = '2023-12-25'");
    await run();
    expect(rowOf("2023-12-25")?.requests).toBe(zoneDayTotals("2023-12-25").requests);
    expect(rowOf("2023-12-25")?.complete).toBe(true);
  });

  test("R12: yesterday and today are replaced, an older whole day is not", async () => {
    await setup({ zone: { history: 30 } }).run();
    const offset = 1000;
    await setup({ zone: { history: 30, offset } }).run();
    expect(rowOf(ZONE_TODAY)?.requests).toBe(zoneDayTotals(ZONE_TODAY).requests + offset);
    expect(rowOf(YESTERDAY)?.requests).toBe(zoneDayTotals(YESTERDAY).requests + offset);
    expect(rowOf("2024-01-13")?.requests).toBe(zoneDayTotals("2024-01-13").requests);
    expect(rowOf("2023-12-17")?.requests).toBe(zoneDayTotals("2023-12-17").requests);
  });

  test("R12: a gap filled in the middle of the history keeps the whole days around it", async () => {
    await setup({ zone: { history: 30 } }).run();
    tamper("DELETE FROM zone_daily WHERE day = '2023-12-20'");
    await setup({ zone: { history: 30, offset: 5 } }).run();
    expect(rowOf("2023-12-20")?.requests).toBe(zoneDayTotals("2023-12-20").requests + 5);
    expect(rowOf("2023-12-21")?.requests).toBe(zoneDayTotals("2023-12-21").requests);
  });
});

describe("failures", () => {
  async function filled() {
    await setup({ zone: { history: 30 } }).run();
    tamper(`UPDATE zone_daily SET requests = 777 WHERE day = '${ZONE_TODAY}'`);
    return store.readZoneDaily();
  }

  test("R16: a negative count changes nothing and is logged as failed", async () => {
    const before = await filled();
    const outcomes = await setup({ zone: { history: 30, malformedDay: YESTERDAY } }).run();
    const result = outcomes[0]?.result;
    expect(!result?.ok && result?.reason).toContain("negative");
    expect(store.readZoneDaily()).toEqual(before);
    const last = store.readRunLog().at(-1);
    expect([last?.dataset, last?.outcome]).toEqual(["zone_daily", "failed"]);
    expect(last?.reason).toContain("negative");
  });

  test("R16: a count of the wrong type changes nothing and is logged as failed", async () => {
    const before = await filled();
    const outcomes = await setup({ zone: { history: 30, wrongTypeDay: YESTERDAY } }).run();
    expect(outcomes[0]?.result.ok).toBe(false);
    expect(store.readZoneDaily()).toEqual(before);
    expect(store.readRunLog().at(-1)?.outcome).toBe("failed");
  });

  test("R16: a reply that reaches the row limit changes nothing and is logged as failed", async () => {
    const before = await filled();
    const outcomes = await setup({ zone: { history: 30, overLimit: true } }).run();
    const result = outcomes[0]?.result;
    expect(!result?.ok && result?.reason).toStartWith("V210 ");
    expect(!result?.ok && result?.reason).toContain("limit of 400 groups");
    expect(store.readZoneDaily()).toEqual(before);
  });

  test("R12: a row dated after the run's today (a run over midnight) is left out", async () => {
    await setup({ zone: { history: 30 } }).run();
    const before = store.readZoneDaily();
    const outcomes = await setup({ zone: { history: 30, futureRow: true } }).run();
    expect(outcomes[0]?.result.ok).toBe(true);
    expect(store.readZoneDaily()).toEqual(before);
  });

  test("R16: a day answered twice changes nothing and is logged as failed", async () => {
    const before = await filled();
    const outcomes = await setup({ zone: { history: 30, duplicateDay: YESTERDAY } }).run();
    const result = outcomes[0]?.result;
    expect(!result?.ok && result?.reason).toBe("V212 zone daily: a day appears twice");
    expect(store.readZoneDaily()).toEqual(before);
    expect(store.readRunLog().at(-1)?.outcome).toBe("failed");
  });

  test("R10: the request carries the zone and the first day only", async () => {
    const { run, sent } = setup({ zone: { history: 30 } });
    await run();
    expect(Object.keys(sent[0] ?? {}).sort()).toEqual(["startDate", "zoneTag"]);
  });

  test("R17: a failed run is logged with its reason, a good one without", async () => {
    await setup({ zone: { history: 30 } }).run();
    await setup({ zone: { history: 30, malformedDay: YESTERDAY } }).run();
    const log = store.readRunLog().map((r) => [r.dataset, r.outcome, r.reason === null]);
    expect(log).toEqual([
      ["zone_daily", "ok", true],
      ["zone_daily", "failed", false],
    ]);
  });

  test("R13: a disabled dataset fails only this dataset, before any query", async () => {
    const clock = new FakeClock();
    const config = testConfig(dir);
    const cloudflare = fakeCloudflare({ disabledDatasets: ["httpRequests1dGroups"] });
    const client = testClient(config, clock, cloudflare.fetch);
    const outcomes = await runDatasets(DATASETS, { client, store, clock, config });
    const byName = new Map(outcomes.map((o) => [o.dataset, o.result]));
    const zone = byName.get("zone_daily");
    expect(zone?.ok).toBe(false);
    expect(!zone?.ok && zone?.reason).toContain("httpRequests1dGroups");
    expect(cloudflare.calls.filter((c) => c.operation === "ZoneDaily")).toEqual([]);
    expect(byName.get("hourly_totals")?.ok).toBe(true);
    expect(store.readZoneDaily()).toEqual([]);
  });
});

describe("recorded shape", () => {
  const read = (name: string) => readFileSync(join(FIXTURES, name), "utf8");

  test("R10: the fixture query is the one the collector sends", () => {
    expect(ZONE_DAILY_QUERY).toBe(read("zone-daily.graphql"));
  });

  test("R10, R16: the recorded answer parses through the real shape", () => {
    const body = JSON.parse(read("zone-daily.json")) as { data: unknown };
    const parsed = groupsShape(zoneDailyGroup)(body.data, "data");
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.value.viewer.zones[0]?.t).toEqual([
      {
        dimensions: { date: "2024-01-14" },
        sum: {
          bytes: 2048000,
          cachedBytes: 1024000,
          cachedRequests: 40,
          pageViews: 30,
          requests: 120,
          threats: 5,
        },
        uniq: { uniques: 22 },
      },
      {
        dimensions: { date: "2024-01-15" },
        sum: {
          bytes: 1536000,
          cachedBytes: 512000,
          cachedRequests: 25,
          pageViews: 18,
          requests: 90,
          threats: 2,
        },
        uniq: { uniques: 15 },
      },
    ]);
  });

  test("R16: a negative count or a text count in the fixture's shape is refused", () => {
    const body = JSON.parse(read("zone-daily.json")) as {
      data: { viewer: { zones: { t: { sum: Record<string, unknown> }[] }[] } };
    };
    const group = body.data.viewer.zones[0]?.t[0];
    if (group === undefined) throw new Error("fixture holds no group");
    group.sum.requests = -1;
    expect(groupsShape(zoneDailyGroup)(body.data, "data").ok).toBe(false);
    group.sum.requests = "120";
    expect(groupsShape(zoneDailyGroup)(body.data, "data").ok).toBe(false);
  });
});
