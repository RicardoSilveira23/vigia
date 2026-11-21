import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { Secret } from "../config/secret";
import { createAnalyticsClient } from "./client";
import { FakeClock, fakeFetch, type Reply } from "./fakes";
import {
  ACCOUNT_SETTINGS_QUERY,
  canRun,
  discoverLimits,
  type Limits,
  ZONE_SETTINGS_QUERY,
} from "./limits";

const FIXTURES = join(import.meta.dir, "../../tests/fixtures/cloudflare");
const TAGS = { zoneTag: "0".repeat(32), accountTag: "a".repeat(32) };
const NOW = new Date("2024-01-15T12:00:00Z");

function read(name: string): string {
  return readFileSync(join(FIXTURES, name), "utf8");
}

const squash = (text: string) => text.replace(/\s+/g, " ").trim();

/** Answers by the query asked, so the two parallel reads do not depend on call order. */
function discover(zone: Reply, account: Reply) {
  const clock = new FakeClock();
  const { fetch: zoneFetch } = fakeFetch(clock, [zone]);
  const { fetch: accountFetch } = fakeFetch(clock, [account]);
  const client = createAnalyticsClient({
    token: new Secret("marker"),
    clock,
    fetch: (url, init) => {
      const query = String(JSON.parse(String(init.body)).query);
      return query.includes("SettingsZone") ? zoneFetch(url, init) : accountFetch(url, init);
    },
  });
  return discoverLimits(client, TAGS, NOW);
}

const zoneOk: Reply = { kind: "json", status: 200, body: JSON.parse(read("settings-zone.json")) };
const accountOk: Reply = {
  kind: "json",
  status: 200,
  body: JSON.parse(read("settings-account.json")),
};

async function limitsOf(): Promise<{ zone: Limits; account: Limits }> {
  const result = await discover(zoneOk, accountOk);
  if (!result.zone.ok || !result.account.ok) throw new Error("discovery failed");
  return { zone: result.zone.limits, account: result.account.limits };
}

describe("R13 limits discovery", () => {
  test("R13: the settings queries in code are the ones probed in the fixtures", () => {
    expect(squash(ZONE_SETTINGS_QUERY)).toBe(squash(read("settings-zone.graphql")));
    expect(squash(ACCOUNT_SETTINGS_QUERY)).toBe(squash(read("settings-account.graphql")));
  });

  test("R13: returns enabled, fields, oldest date and longest period per dataset", async () => {
    const { zone, account } = await limitsOf();
    const http = zone.httpRequestsAdaptiveGroups;
    expect(http?.enabled).toBe(true);
    expect(http?.availableFields).toContain("count");
    expect(http?.availableFields).toContain("dimensions_datetimeHour");
    expect(http?.longestPeriodSeconds).toBe(30 * 86400);
    expect(http?.oldestDate.toISOString()).toBe("2023-12-15T12:00:00.000Z");
    expect(http?.maxFields).toBe(40);
    expect(zone.httpRequests1dGroups?.longestPeriodSeconds).toBe(31539600);
    expect(zone.firewallEventsAdaptiveGroups?.enabled).toBe(false);
    expect(account.rumPageloadEventsAdaptiveGroups?.enabled).toBe(true);
  });

  test("R13: a field missing from one scope answer fails that scope only", async () => {
    const body = JSON.parse(read("settings-zone.json"));
    delete body.data.viewer.zones[0].settings.httpRequests1dGroups.maxDuration;
    const result = await discover({ kind: "json", status: 200, body }, accountOk);
    expect(result.zone.ok).toBe(false);
    if (result.zone.ok) throw new Error("expected a failure");
    expect(result.zone.failure.kind).toBe("malformed");
    expect(result.zone.failure.reason).toContain("maxDuration");
    expect(result.account.ok).toBe(true);
  });

  test("R13: a failed scope keeps its reason and the other scope still counts", async () => {
    const result = await discover(
      { kind: "json", status: 200, body: JSON.parse(read("error-no-access.json")) },
      accountOk,
    );
    if (result.zone.ok) throw new Error("expected a failure");
    expect(result.zone.failure.kind).toBe("unauthorised");
    expect(result.account.ok).toBe(true);
  });

  test("R13: an empty zone list is malformed", async () => {
    const result = await discover(
      { kind: "json", status: 200, body: { data: { viewer: { zones: [] } } } },
      accountOk,
    );
    expect(result.zone.ok).toBe(false);
  });
});

describe("R13 can a query run", () => {
  const start = new Date("2024-01-14T12:00:00Z");
  const base = { dataset: "httpRequestsAdaptiveGroups", fields: ["count"], start, end: NOW };

  test("R13: a query inside every limit can run", async () => {
    const { zone } = await limitsOf();
    expect(canRun(zone, base)).toEqual({ ok: true });
  });

  test("R13: a disabled dataset cannot run, and only its dependents are affected", async () => {
    const { zone } = await limitsOf();
    expect(canRun(zone, { ...base, dataset: "firewallEventsAdaptiveGroups" })).toEqual({
      ok: false,
      reason: "disabled",
    });
    expect(canRun(zone, { ...base, dataset: "httpRequests1dGroups", fields: [] }).ok).toBe(true);
  });

  test("R13: a dataset Cloudflare did not report cannot run", async () => {
    const { zone } = await limitsOf();
    expect(canRun(zone, { ...base, dataset: "madeUpGroups" })).toEqual({
      ok: false,
      reason: "unknown-dataset",
    });
  });

  test("R13: a field that is not available names that field", async () => {
    const { zone } = await limitsOf();
    expect(canRun(zone, { ...base, fields: ["count", "dimensions_refererHost"] })).toEqual({
      ok: false,
      reason: "field-unavailable",
      field: "dimensions_refererHost",
    });
  });

  test("R13: too many fields, too old a start and too long a period are refused", async () => {
    const { zone } = await limitsOf();
    const many = Array.from({ length: 41 }, () => "count");
    expect(canRun(zone, { ...base, fields: many })).toEqual({
      ok: false,
      reason: "too-many-fields",
    });
    expect(canRun(zone, { ...base, start: new Date("2023-12-01T00:00:00Z") })).toEqual({
      ok: false,
      reason: "too-old",
    });
    expect(
      canRun(zone, {
        ...base,
        start: new Date("2023-12-16T00:00:00Z"),
        end: new Date("2024-01-16T12:00:00Z"),
      }),
    ).toEqual({ ok: false, reason: "period-too-long" });
  });
});
