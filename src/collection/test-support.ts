import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { Config } from "../config";
import { Secret } from "../config/secret";
import { createAnalyticsClient, type FetchLike } from "./client";
import type { FakeClock } from "./fakes";
import { DAY_MS, HOUR_MS } from "./window";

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
  /** The single host of a per-site query. */
  readonly host: string | undefined;
  /** The action filter of a security rules query. */
  readonly action: string | undefined;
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
  const all = body.data.viewer.zones[0]?.settings;
  const settings = all?.httpRequestsAdaptiveGroups;
  if (settings !== undefined) {
    Object.assign(settings, options.limits ?? {});
  }
  const missing = options.missingFields ?? [];
  for (const name of ["httpRequestsAdaptiveGroups", "firewallEventsAdaptiveByTimeGroups"]) {
    const found = all?.[name];
    if (found !== undefined && missing.length > 0 && Array.isArray(found.availableFields)) {
      found.availableFields = found.availableFields.filter(
        (field: unknown) => !missing.includes(String(field)),
      );
    }
  }
  for (const name of options.disabledDatasets ?? []) {
    const found = all?.[name];
    if (found !== undefined) found.enabled = false;
  }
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
  /** Field names the zone settings leave out of httpRequestsAdaptiveGroups. */
  missingFields?: readonly string[];
  daily?: DailyOptions;
  security?: SecurityOptions;
  /** Datasets the zone settings report as disabled. */
  disabledDatasets?: readonly string[];
}

export interface SecurityOptions {
  /** Distinct blocked paths (default 150), with counts from `paths + 50` down to 51. */
  paths?: number;
  /** Distinct rules that blocked requests (default 3). */
  rules?: number;
  /** Adds a rule with a description of 600 characters and a lone surrogate. */
  oddRules?: boolean;
  /** Adds paths with a query string, a fragment and lone surrogates, and one of 2,000 characters. */
  oddPaths?: boolean;
  sampleInterval?: number;
  /** Answers with every group, ignoring the limit in the query. */
  overLimit?: boolean;
  /** The rule counts of the day starting on this date (YYYY-MM-DD) hold a negative count. */
  malformedDay?: string;
}

export interface DailyOptions {
  /** The path breakdowns hold this many distinct values, with counts of 1 to 3. */
  distinct?: number;
  /** Adds paths with a query string and a fragment. */
  queryString?: boolean;
  /** Adds a path of 2,000 characters. */
  longPath?: boolean;
  sampleInterval?: number;
  /** The answer for the day starting on this date (YYYY-MM-DD) has a negative count. */
  malformedDay?: string;
  /** Answers with every group, ignoring the limit in the query. */
  overLimit?: boolean;
  /** No traffic at all on this date (YYYY-MM-DD). */
  silentDay?: string;
}

interface Slice {
  readonly value: string | number;
  readonly count: number;
}

function split(total: number, parts: readonly (readonly [string | number, number])[]): Slice[] {
  const out: Slice[] = [];
  let left = total;
  parts.forEach(([value, weight], i) => {
    const count = i === parts.length - 1 ? left : Math.floor(total * weight);
    left -= count;
    if (count > 0) out.push({ value, count });
  });
  return out;
}

function errorTotals(requests: number) {
  const n404 = Math.floor(requests * 0.1);
  const n500 = Math.floor(requests * 0.04);
  const n503 = Math.floor(requests * 0.02);
  return { n404, n500, n503 };
}

function many(prefix: string, n: number): Slice[] {
  return Array.from({ length: n }, (_, i) => ({
    value: `${prefix}${String(i).padStart(3, "0")}`,
    count: 1 + (i % 3),
  }));
}

/** Every group Cloudflare holds for one site over a window, for one daily operation. */
export function dailyGroups(
  operation: string,
  site: string,
  startMs: number,
  endMs: number,
  daily: DailyOptions = {},
): Slice[] {
  if (new Date(startMs).toISOString().slice(0, 10) === daily.silentDay) return [];
  const sum = (pick: (t: Traffic) => number) => {
    let total = 0;
    for (let h = startMs; h < endMs; h += HOUR_MS) total += pick(traffic(site, h));
    return total;
  };
  const requests = sum((t) => t.requests);
  const { n404, n500, n503 } = errorTotals(requests);
  const extras = (): Slice[] => [
    ...(daily.queryString
      ? [
          { value: "/search?q=first&token=abc", count: 3 },
          { value: "/search?q=second", count: 2 },
          { value: "/page#section", count: 1 },
        ]
      : []),
    ...(daily.longPath ? [{ value: `/${"x".repeat(1999)}`, count: 1 }] : []),
  ];
  const paths = (): Slice[] => [
    ...(daily.distinct === undefined
      ? split(
          sum((t) => t.pageViews),
          [
            ["/", 0.5],
            ["/about/", 0.3],
            ["/first-post/", 0],
          ],
        )
      : many("/p/", daily.distinct)),
    ...extras(),
  ];
  switch (operation) {
    case "DailyTotals":
      return [{ value: site, count: requests }].filter((s) => s.count > 0);
    case "DailyPathsTotals": {
      const count = paths().reduce((n, s) => n + s.count, 0);
      return count > 0 ? [{ value: site, count }] : [];
    }
    case "DailyPaths":
      return paths();
    case "DailyCountries":
      return split(requests, [
        ["PT", 0.6],
        ["US", 0.3],
        ["DE", 0],
      ]);
    case "DailyStatuses":
      return [
        { value: 404, count: n404 },
        { value: 500, count: n500 },
        { value: 503, count: n503 },
        { value: 200, count: requests - n404 - n500 - n503 },
      ].filter((slice) => slice.count > 0);
    case "DailyCache": {
      const hit = sum((t) => t.cachedRequests);
      return [
        { value: "hit", count: hit },
        { value: "miss", count: requests - hit },
      ].filter((slice) => slice.count > 0);
    }
    case "DailyUserAgents":
      return split(requests, [
        ["Mozilla/5.0 (X11; Linux x86_64) Example", 0.7],
        ["curl/8.0.0", 0],
      ]);
    case "DailyPaths404":
      return daily.distinct === undefined
        ? split(n404, [
            ["/missing/a", 0.6],
            ["/missing/b", 0],
          ])
        : many("/gone/", daily.distinct);
    case "DailyPaths5xx":
      return daily.distinct === undefined
        ? split(n500 + n503, [
            ["/api/export", 0.5],
            ["/api/report", 0],
          ])
        : many("/broken/", daily.distinct);
    default:
      return [];
  }
}

const DAILY_DIMENSIONS: Record<string, string> = {
  DailyTotals: "clientRequestHTTPHost",
  DailyPathsTotals: "clientRequestHTTPHost",
  DailyPaths: "clientRequestPath",
  DailyCountries: "clientCountryName",
  DailyStatuses: "edgeResponseStatus",
  DailyCache: "cacheStatus",
  DailyUserAgents: "userAgent",
  DailyPaths404: "clientRequestPath",
  DailyPaths5xx: "clientRequestPath",
};

function dailyAnswer(
  operation: string,
  query: string,
  variables: { start?: string; end?: string; host?: string; hosts?: string[] },
  daily: DailyOptions,
): unknown[] {
  const dimension = DAILY_DIMENSIONS[operation];
  if (dimension === undefined) return [];
  const startMs = Date.parse(variables.start ?? "");
  const endMs = Date.parse(variables.end ?? "");
  const sites = operation.endsWith("Totals") ? (variables.hosts ?? []) : [variables.host ?? ""];
  const limit = Number(/limit: (\d+)/.exec(query)?.[1] ?? "0");
  const groups: unknown[] = [];
  for (const site of sites) {
    const slices = dailyGroups(operation, site, startMs, endMs, daily).sort(
      (a, b) => b.count - a.count || String(a.value).localeCompare(String(b.value)),
    );
    for (const slice of daily.overLimit ? slices : slices.slice(0, limit)) {
      groups.push({
        count: slice.count,
        avg: { sampleInterval: daily.sampleInterval ?? 1 },
        dimensions: { [dimension]: slice.value },
      });
    }
  }
  const first = groups[0] as { count: number } | undefined;
  if (first !== undefined && new Date(startMs).toISOString().slice(0, 10) === daily.malformedDay) {
    first.count = -1;
  }
  return groups;
}

/** The rules and counts the fake holds per action: three rules block, two act otherwise. */
export function securityRuleCounts(
  action: string,
  options: SecurityOptions = {},
): [string, number][] {
  if (action === "block") {
    const out: [string, number][] = Array.from({ length: options.rules ?? 3 }, (_, i) => [
      `Block rule ${i}`,
      1500 - i,
    ]);
    // A description of 600 characters ending in a lone surrogate.
    if (options.oddRules) out.push([`${"r".repeat(600)}�`, 5]);
    return out;
  }
  if (action === "challenge") return [["Block rule 0", 7]];
  if (action === "managed_challenge") return [["Managed rule", 2]];
  return [];
}

/** The path groups the fake holds, as [path, count]: counts are distinct, so the top is clear. */
export function securityPathCounts(options: SecurityOptions = {}): [string, number][] {
  const n = options.paths ?? 150;
  const out: [string, number][] = Array.from({ length: n }, (_, i) => [
    `/blocked/${String(i).padStart(3, "0")}`,
    n + 50 - i,
  ]);
  if (options.oddPaths) {
    out.push(["/search?q=first&token=abc", 1000], ["/search?q=second#top", 900]);
    out.push(["/lone-\ud800", 800], ["/lone-\udfff", 700], [`/${"x".repeat(1999)}`, 600]);
  }
  return out;
}

function securityAnswer(
  operation: string,
  query: string,
  variables: { start?: string; end?: string; action?: string },
  options: SecurityOptions,
): unknown[] {
  const limit = Number(/limit: (\d+)/.exec(query)?.[1] ?? "0");
  const avg = { sampleInterval: options.sampleInterval ?? 1 };
  if (operation === "SecurityPaths") {
    const groups = securityPathCounts(options)
      .sort((a, b) => b[1] - a[1])
      .slice(0, options.overLimit ? undefined : limit);
    return groups.map(([path, count]) => ({
      count,
      avg,
      dimensions: { clientRequestPath: path },
    }));
  }
  const held = securityRuleCounts(variables.action ?? "", options);
  const groups: unknown[] = [];
  // One group per rule and day of the period asked for.
  for (
    let d = Date.parse(variables.start ?? "");
    d < Date.parse(variables.end ?? "");
    d += DAY_MS
  ) {
    const date = new Date(d).toISOString().slice(0, 10);
    for (const [description, count] of held) {
      const n = date === options.malformedDay ? -1 : count;
      groups.push({ count: n, avg, dimensions: { date, description } });
    }
  }
  return options.overLimit ? groups : groups.slice(0, limit);
}

export function fakeCloudflare(options: CloudflareOptions = {}) {
  const calls: Call[] = [];
  const fetch: FetchLike = (_url, init) => {
    const body = JSON.parse(String(init.body)) as {
      query: string;
      variables: {
        start?: string;
        end?: string;
        hosts?: string[];
        host?: string;
        action?: string;
      };
    };
    if (body.query.includes("SettingsZone"))
      return Promise.resolve(json(200, zoneSettings(options)));
    if (body.query.includes("SettingsAccount")) {
      return Promise.resolve(json(200, read("settings-account.json")));
    }
    const operation = /query (\w+)/.exec(body.query)?.[1] ?? "unknown";
    const start = body.variables.start ?? "";
    const end = body.variables.end ?? "";
    calls.push({
      operation,
      query: body.query,
      hosts: body.variables.hosts,
      host: body.variables.host,
      action: body.variables.action,
      start,
      end,
    });
    if (options.failStart === start) return Promise.resolve(json(401, {}));
    if (operation === "SecurityRules" || operation === "SecurityPaths") {
      const answer = securityAnswer(operation, body.query, body.variables, options.security ?? {});
      return Promise.resolve(json(200, wrap(answer)));
    }
    if (operation.startsWith("Daily")) {
      const answer = dailyAnswer(operation, body.query, body.variables, options.daily ?? {});
      return Promise.resolve(json(200, wrap(answer)));
    }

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
