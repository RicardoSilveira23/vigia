import { Database } from "bun:sqlite";
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DATASETS, type Dataset, runDatasets } from "./datasets";
import { FakeClock } from "./fakes";
import { ACTIONS, SECURITY_DATASETS, securityPaths, securityRules } from "./security";
import { openStore, STORE_FILE, type Store } from "./store";
import {
  type CloudflareOptions,
  fakeCloudflare,
  SITES,
  securityPathCounts,
  securityRuleCounts,
  testClient,
  testConfig,
} from "./test-support";

const SITE = SITES[0];
const OTHER = SITES[1];
const DAYS = ["2024-01-14", "2024-01-15"];

let dir = "";
let store: Store;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "vigia-security-"));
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
  const client = testClient(config, clock, cloudflare.fetch);
  const run = (datasets: readonly Dataset[] = SECURITY_DATASETS) =>
    runDatasets(datasets, { client, store, clock, config });
  return { run, calls: cloudflare.calls };
}

function paths(site: string, day: string) {
  return store
    .readDaily()
    .rows.filter((r) => r.breakdown === "security_path" && r.site === site && r.day === day);
}

function rules(site: string, day: string) {
  return store.readSecurityRules().filter((r) => r.site === site && r.day === day);
}

function tamper(...statements: string[]): void {
  const db = new Database(join(dir, STORE_FILE));
  for (const statement of statements) db.run(statement);
  db.close();
}

describe("registration", () => {
  test("R7: both security datasets are registered with the run", () => {
    expect(DATASETS.map((d) => d.name).slice(-9, -7)).toEqual(["security_rules", "security_paths"]);
    expect(SECURITY_DATASETS).toEqual([securityRules, securityPaths]);
  });
});

describe("security counts by rule and action", () => {
  test("R7: stores the count of each rule by action, per site and day", async () => {
    const outcomes = await setup().run([securityRules]);
    expect(outcomes).toEqual([{ dataset: "security_rules", result: { ok: true } }]);
    const expected = ACTIONS.flatMap((action) =>
      securityRuleCounts(action).map(([rule, requests]) => ({ rule, action, requests })),
    );
    expect(expected.filter((e) => e.action === "block")).toHaveLength(3);
    for (const site of SITES) {
      for (const day of DAYS) {
        const stored = rules(site, day).map((r) => ({
          rule: r.rule,
          action: r.action,
          requests: r.requests,
        }));
        const sort = (list: typeof stored) =>
          [...list].sort((a, b) => `${a.action}${a.rule}`.localeCompare(`${b.action}${b.rule}`));
        expect(sort(stored)).toEqual(sort(expected));
      }
    }
  });

  test("R7: one query per action, each with the host filter and a host", async () => {
    const { run, calls } = setup();
    await run([securityRules]);
    const asked = calls.filter((c) => c.operation === "SecurityRules");
    expect(new Set(asked.map((c) => c.action))).toEqual(new Set(ACTIONS));
    // The 31-day backfill takes 5 batches of up to 7 days: one query per site, action and batch.
    expect(asked).toHaveLength(SITES.length * ACTIONS.length * 5);
    for (const call of asked) {
      expect(call.query).toContain("clientRequestHTTPHost: $host");
      expect(call.query).toContain("action: $action");
      expect(SITES as readonly (string | undefined)[]).toContain(call.host);
    }
    for (const site of SITES) {
      for (const action of ACTIONS) {
        expect(asked.some((c) => c.host === site && c.action === action)).toBe(true);
      }
    }
  });

  test("R7: the stored rows hold counts only, with no address, agent or expression", async () => {
    await setup().run([securityRules]);
    const db = new Database(join(dir, STORE_FILE), { readonly: true });
    const columns = (db.query("PRAGMA table_info(security_rules)").all() as { name: string }[]).map(
      (c) => c.name,
    );
    db.close();
    expect(columns).toEqual(["site", "day", "action", "rule", "requests", "sampled"]);
  });

  test("R20: a sampled answer is flagged", async () => {
    await setup({ security: { sampleInterval: 2 } }).run([securityRules]);
    expect(rules(SITE, "2024-01-14").every((r) => r.sampled)).toBe(true);
  });

  test("R19: a rule description is cut to 512 code points and made well-formed", async () => {
    await setup({ security: { oddRules: true } }).run([securityRules]);
    const kept = rules(SITE, "2024-01-14").map((r) => r.rule);
    expect(kept).toContain("r".repeat(512));
    for (const rule of kept) {
      expect(Array.from(rule).length).toBeLessThanOrEqual(512);
      expect(rule.isWellFormed()).toBe(true);
    }
  });

  test("R16: a negative count discards the whole answer", async () => {
    const outcomes = await setup({ security: { malformedDay: "2024-01-14" } }).run([securityRules]);
    expect(outcomes[0]?.result.ok).toBe(false);
    expect(store.readSecurityRules()).toEqual([]);
    expect(store.readDaily().days).toEqual([]);
    expect(store.readRunLog()[0]?.reason).toContain("negative");
    expect(store.readRunLog()[0]?.reason).not.toContain("token-marker");
  });

  test("R7: a reply of 1,000 rows counts as a failure and stores nothing", async () => {
    const outcomes = await setup({ security: { rules: 1000 } }).run([securityRules]);
    expect(outcomes[0]?.result.ok).toBe(false);
    expect(store.readSecurityRules()).toEqual([]);
    expect(store.readRunLog()[0]?.reason).toContain("limit of 1000");
  });
});

describe("most blocked paths", () => {
  test("R7: 150 blocked paths store exactly the 100 highest, with their counts", async () => {
    const { run, calls } = setup();
    const outcomes = await run([securityPaths]);
    expect(outcomes).toEqual([{ dataset: "security_paths", result: { ok: true } }]);
    const expected = securityPathCounts()
      .sort((a, b) => b[1] - a[1])
      .slice(0, 100);
    for (const site of SITES) {
      for (const day of DAYS) {
        const stored = paths(site, day);
        expect(stored).toHaveLength(100);
        expect(stored.every((r) => !r.other)).toBe(true);
        expect(stored.map((r) => [r.value, r.requests]).sort()).toEqual([...expected].sort());
      }
    }
    for (const call of calls.filter((c) => c.operation === "SecurityPaths")) {
      expect(call.query).toContain("clientRequestHTTPHost: $host");
      expect(call.query).toContain('requestSource: "eyeball"');
      expect(call.query).toContain(
        'securityAction_in: ["block", "challenge", "jschallenge", "managed_challenge"]',
      );
      expect(call.query).not.toContain("securityAction_neq");
      expect(call.query).not.toMatch(/dimensions {[^}]*securityAction/);
      expect(call.query).toContain("limit: 100");
      expect(call.host).toBeDefined();
    }
  });

  test("R18, R19: query strings and fragments are dropped, long paths cut, surrogates repaired", async () => {
    await setup({ security: { paths: 5, oddPaths: true } }).run([securityPaths]);
    const stored = new Map(paths(SITE, "2024-01-14").map((r) => [r.value, r.requests]));
    // Two query strings of one path merge into one row.
    expect(stored.get("/search")).toBe(1900);
    expect(stored.has("/search?q=first&token=abc")).toBe(false);
    for (const value of stored.keys()) expect(value).not.toMatch(/[?#]/);
    // A path of 2,000 characters is kept at 512 code points.
    expect(stored.get(`/${"x".repeat(511)}`)).toBe(600);
    // Two lone surrogates become the same well-formed path and merge.
    expect(stored.get("/lone-�")).toBe(1500);
    for (const value of stored.keys()) expect(value.isWellFormed()).toBe(true);
  });

  test("R7: more than 100 groups in a reply is a failure and stores nothing", async () => {
    const outcomes = await setup({ security: { overLimit: true } }).run();
    const byName = new Map(outcomes.map((o) => [o.dataset, o.result.ok]));
    expect(byName.get("security_paths")).toBe(false);
    expect(store.readDaily().rows).toEqual([]);
    expect(store.readRunLog().find((e) => e.dataset === "security_paths")?.reason).toContain(
      "limit of 100",
    );
    // The other dataset is not affected.
    expect(byName.get("security_rules")).toBe(true);
    expect(store.readSecurityRules().length).toBeGreaterThan(0);
  });
});

describe("unavailable datasets and fields", () => {
  test("R7, R13: a disabled dataset stores nothing, is recorded, and the others still run", async () => {
    const { run, calls } = setup({ disabledDatasets: ["firewallEventsAdaptiveByTimeGroups"] });
    const outcomes = await run(DATASETS);
    expect(outcomes.filter((o) => !o.result.ok).map((o) => o.dataset)).toEqual(["security_rules"]);
    const entry = store.readRunLog().find((e) => e.dataset === "security_rules");
    expect(entry?.outcome).toBe("failed");
    expect(entry?.reason).toContain("firewallEventsAdaptiveByTimeGroups");
    expect(store.readSecurityRules()).toEqual([]);
    expect(calls.some((c) => c.operation === "SecurityRules")).toBe(false);
    expect(store.readRunLog().filter((e) => e.outcome === "ok")).toHaveLength(DATASETS.length - 1);
    expect(paths(SITE, "2024-01-14")).toHaveLength(100);
    expect(store.readHourly().length).toBeGreaterThan(0);
  });

  test("R13: a field the zone leaves out stops only the dataset that needs it", async () => {
    const outcomes = await setup({ missingFields: ["dimensions_securityAction"] }).run();
    expect(outcomes.map((o) => [o.dataset, o.result.ok])).toEqual([
      ["security_rules", true],
      ["security_paths", false],
    ]);
    const entry = store.readRunLog().find((e) => e.dataset === "security_paths");
    expect(entry?.reason).toContain("dimensions_securityAction");
    expect(store.readDaily().rows).toEqual([]);
  });

  test("R13: a description field the zone leaves out stops the rules dataset", async () => {
    const outcomes = await setup({ missingFields: ["dimensions_description"] }).run();
    expect(outcomes.map((o) => [o.dataset, o.result.ok])).toEqual([
      ["security_rules", false],
      ["security_paths", true],
    ]);
    expect(store.readSecurityRules()).toEqual([]);
  });
});

describe("replacement", () => {
  test("R12: running twice leaves identical rows", async () => {
    const { run } = setup();
    await run();
    const first = { rules: store.readSecurityRules(), daily: store.readDaily() };
    await run();
    expect({ rules: store.readSecurityRules(), daily: store.readDaily() }).toEqual(first);
    expect(first.rules.length).toBeGreaterThan(0);
  });

  test("R12: stale rows of yesterday and today are replaced, older whole days are untouched", async () => {
    const { run } = setup();
    await run();
    tamper(
      "UPDATE security_rules SET requests = 999 WHERE day = '2024-01-10'",
      "INSERT INTO security_rules VALUES ('example.com', '2024-01-14', 'block', 'Stale rule', 5, 0)",
      "INSERT INTO security_rules VALUES ('example.com', '2024-01-15', 'block', 'Stale rule', 5, 0)",
      "UPDATE daily_breakdowns SET requests = 999 WHERE breakdown = 'security_path' AND day = '2024-01-10'",
      "INSERT INTO daily_breakdowns VALUES ('example.com', '2024-01-15', 'security_path', 0, '/stale', 5, 0)",
    );
    await run();
    const all = store.readSecurityRules();
    expect(all.some((r) => r.rule === "Stale rule")).toBe(false);
    const old = all.filter((r) => r.day === "2024-01-10");
    expect(old.length).toBeGreaterThan(0);
    expect(old.every((r) => r.requests === 999)).toBe(true);
    expect(rules(SITE, "2024-01-14")).toHaveLength(rules(OTHER, "2024-01-14").length);
    const daily = store.readDaily().rows.filter((r) => r.breakdown === "security_path");
    expect(daily.some((r) => r.value === "/stale")).toBe(false);
    expect(daily.filter((r) => r.day === "2024-01-10").every((r) => r.requests === 999)).toBe(true);
    expect(paths(SITE, "2024-01-15")).toHaveLength(100);
  });

  test("R12: a day without a whole-day marker is fetched again", async () => {
    const { run } = setup();
    await run();
    tamper(
      "DELETE FROM security_rules WHERE day = '2024-01-10'",
      "DELETE FROM daily_days WHERE breakdown = 'security_rule' AND day = '2024-01-10'",
    );
    await run();
    expect(rules(SITE, "2024-01-10").length).toBeGreaterThan(0);
  });

  test("R17: each dataset has its own run-log entry", async () => {
    await setup().run();
    expect(store.readRunLog().map((e) => [e.dataset, e.outcome])).toEqual([
      ["security_rules", "ok"],
      ["security_paths", "ok"],
    ]);
  });
});
