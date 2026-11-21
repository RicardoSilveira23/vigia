import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { Config } from "../config";
import { Secret } from "../config/secret";
import { createAnalyticsClient, type FetchLike } from "./client";
import type { FakeClock } from "./fakes";
import { HOUR_MS } from "./window";

// Shared by the tests: a Cloudflare that answers from a formula, so a 48-hour fixture is data.

const FIXTURES = join(import.meta.dir, "../../tests/fixtures/cloudflare");

export const SITES = ["example.com", "blog.example.com"] as const;

export function testConfig(dataDir: string): Config {
  return {
    zoneTag: "0".repeat(32),
    accountTag: "a".repeat(32),
    sites: SITES.map((hostname) => ({ hostname })),
    watchedPaths: [],
    listen: { address: "127.0.0.1", port: 8787 },
    allowedHosts: ["vigia.example.com"],
    token: new Secret("token-marker-do-not-print-0000"),
    dataDir,
  };
}

export interface Traffic {
  requests: number;
  pageViews: number;
  visits: number;
  bytes: number;
  cachedRequests: number;
}

/** What the fake Cloudflare holds for one site and hour; some hours have no traffic at all. */
export function traffic(site: string, hourStart: number): Traffic {
  const hour = Math.floor(hourStart / HOUR_MS);
  const index = site === SITES[0] ? 0 : 1;
  const requests = hour % 5 === 0 ? 0 : 10 + (hour % 7) + index;
  return {
    requests,
    pageViews: Math.floor(requests / 3),
    visits: Math.floor(requests / 4),
    bytes: requests * 1000,
    cachedRequests: Math.floor(requests / 2),
  };
}

export interface Call {
  readonly operation: string;
  readonly query: string;
  readonly hosts: readonly string[] | undefined;
  readonly start: string;
  readonly end: string;
}

function read(name: string): unknown {
  return JSON.parse(readFileSync(join(FIXTURES, name), "utf8"));
}

function zoneSettings(options: CloudflareOptions): unknown {
  const body = read("settings-zone.json") as {
    data: { viewer: { zones: { settings: Record<string, Record<string, unknown>> }[] } };
  };
  const settings = body.data.viewer.zones[0]?.settings.httpRequestsAdaptiveGroups;
  if (settings !== undefined) Object.assign(settings, options.limits ?? {});
  return body;
}

function wrap(groups: unknown[]) {
  return { data: { viewer: { zones: [{ t: groups }] } }, errors: null };
}

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status });
}

export interface CloudflareOptions {
  failStart?: string;
  groupsPerAnswer?: number;
  /** Changes what the zone settings say about httpRequestsAdaptiveGroups. */
  limits?: { enabled?: boolean; notOlderThan?: number };
  /** Answers with groups of hosts that were not asked for, as a careless server might. */
  ignoreHostFilter?: boolean;
}

export function fakeCloudflare(options: CloudflareOptions = {}) {
  const calls: Call[] = [];
  const fetch: FetchLike = (_url, init) => {
    const body = JSON.parse(String(init.body)) as {
      query: string;
      variables: { start?: string; end?: string; hosts?: string[] };
    };
    if (body.query.includes("SettingsZone"))
      return Promise.resolve(json(200, zoneSettings(options)));
    if (body.query.includes("SettingsAccount")) {
      return Promise.resolve(json(200, read("settings-account.json")));
    }
    const operation = /query (\w+)/.exec(body.query)?.[1] ?? "unknown";
    const start = body.variables.start ?? "";
    const end = body.variables.end ?? "";
    calls.push({ operation, query: body.query, hosts: body.variables.hosts, start, end });
    if (options.failStart === start) return Promise.resolve(json(401, {}));

    const groups: unknown[] = [];
    for (let h = Date.parse(start); h < Date.parse(end); h += HOUR_MS) {
      const hour = new Date(h).toISOString().replace(".000Z", "Z");
      for (const site of [...SITES, "other.example.com"]) {
        const hosts = body.variables.hosts;
        if (!options.ignoreHostFilter && hosts !== undefined && !hosts.includes(site)) continue;
        const t = traffic(site, h);
        const dimensions = { datetimeHour: hour, clientRequestHTTPHost: site };
        if (operation === "HttpHourly" && t.requests > 0) {
          groups.push({
            count: t.requests,
            sum: { visits: t.visits, edgeResponseBytes: t.bytes },
            dimensions,
          });
        } else if (operation === "HttpHourlyPageviews" && t.pageViews > 0) {
          groups.push({ count: t.pageViews, dimensions });
        } else if (operation === "HttpHourlyCache" && t.requests > 0) {
          groups.push({
            count: t.cachedRequests,
            dimensions: { ...dimensions, cacheStatus: "hit" },
          });
          groups.push({
            count: t.requests - t.cachedRequests,
            dimensions: { ...dimensions, cacheStatus: "miss" },
          });
        }
      }
    }
    const padded = options.groupsPerAnswer;
    while (padded !== undefined && groups.length < padded) groups.push(groups[0]);
    return Promise.resolve(json(200, wrap(groups)));
  };
  return { fetch, calls };
}

export function testClient(config: Config, clock: FakeClock, fetch: FetchLike) {
  return createAnalyticsClient({ token: config.token, clock, fetch });
}
