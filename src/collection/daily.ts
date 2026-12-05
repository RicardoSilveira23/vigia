import { coded } from "../errors/reason";
import { capBreakdown, type Entry, normalizePath, planDays, truncate } from "./daily-rules";
import type { Dataset, DatasetContext, DatasetResult } from "./datasets";
import { groupsShape, integer, QUERY_LIMIT } from "./hourly";
import { describeFailure, oldestHour, refusal, usable } from "./limits-access";
import { number, object, type Shape, string } from "./shape";
import { type DailyDay, type DailyRow, dayIso, dayKey } from "./store";
import { type Chunk, DAY_MS } from "./window";

// Daily breakdowns per site (R4, R5, R6): one dataset per breakdown, each with its own queries,
// its own transaction and its own run-log entry, so a failure affects only that breakdown.
// There is no referrer breakdown: the edge dataset has no referrer field; referrer hosts come
// from browser analytics.

const DATASET = "httpRequestsAdaptiveGroups";
const BREAKDOWN_LIMIT = 200;
const ERROR_PATH_LIMIT = 100;

const PAGE_VIEW_FILTER = `edgeResponseContentTypeName: "html" edgeResponseStatus_geq: 200 edgeResponseStatus_lt: 300`;

/** A sampling interval: a number that is not negative. */
export const interval: Shape<number> = (value, path) => {
  const parsed = number(value, path);
  if (!parsed.ok) return parsed;
  return parsed.value < 0 ? { ok: false, path, problem: "negative" } : parsed;
};

interface Group<D> {
  readonly count: number;
  readonly sampleInterval: number;
  readonly value: D;
}

/** One group of a breakdown answer: a count, a sampling interval and the one dimension asked for. */
function groupShape<D>(dimension: string, shape: Shape<D>): Shape<Group<D>> {
  const base = object({ count: integer, avg: object({ sampleInterval: interval }) });
  const dimensions = object({ [dimension]: shape });
  return (value, path) => {
    const parsed = base(value, path);
    if (!parsed.ok) return parsed;
    const found = dimensions((value as { dimensions?: unknown }).dimensions, `${path}.dimensions`);
    if (!found.ok) return found;
    return {
      ok: true,
      value: {
        count: parsed.value.count,
        sampleInterval: parsed.value.avg.sampleInterval,
        value: found.value[dimension] as D,
      },
    };
  };
}

interface Spec {
  readonly dataset: string;
  /** The `breakdown` column of the store. */
  readonly breakdown: string;
  readonly operation: string;
  readonly dimension: string;
  readonly value: Shape<string | number>;
  readonly limit: number;
  /** Filter terms of the breakdown, after the host filter. */
  readonly filter: string;
  /** Fields the filter and the dimension need, in the names of the limits settings. */
  readonly fields: readonly string[];
  /** The totals query that gives the day's total for "other"; none for the error paths. */
  readonly totals: { readonly operation: string; readonly filter: string } | undefined;
  readonly clean: (value: string) => string;
}

function breakdownQuery(spec: Spec): string {
  return `query ${spec.operation}($zoneTag: string, $start: Time, $end: Time, $host: string) {
  viewer {
    zones(filter: { zoneTag: $zoneTag }) {
      t: httpRequestsAdaptiveGroups(
        limit: ${spec.limit}
        filter: {
          datetime_geq: $start
          datetime_lt: $end
          requestSource: "eyeball"
          clientRequestHTTPHost: $host
          ${spec.filter}
        }
        orderBy: [count_DESC]
      ) {
        count
        avg {
          sampleInterval
        }
        dimensions {
          ${spec.dimension}
        }
      }
    }
  }
}
`;
}

/** The day's figures per host, to work out "other". */
function totalsQuery(operation: string, filter: string): string {
  return `query ${operation}($zoneTag: string, $start: Time, $end: Time, $hosts: [string!]) {
  viewer {
    zones(filter: { zoneTag: $zoneTag }) {
      t: httpRequestsAdaptiveGroups(
        limit: ${QUERY_LIMIT}
        filter: {
          datetime_geq: $start
          datetime_lt: $end
          requestSource: "eyeball"
          clientRequestHTTPHost_in: $hosts
          ${filter}
        }
        orderBy: [count_DESC]
      ) {
        count
        avg {
          sampleInterval
        }
        dimensions {
          clientRequestHTTPHost
        }
      }
    }
  }
}
`;
}

const COMMON_FIELDS = [
  "count",
  "avg_sampleInterval",
  "dimensions_clientRequestHTTPHost",
  "dimensions_requestSource",
];
const PAGE_VIEW_FIELDS = [
  "dimensions_edgeResponseContentTypeName",
  "dimensions_edgeResponseStatus",
];

function spec(
  input: Omit<Spec, "fields" | "clean" | "filter" | "limit" | "totals" | "value"> &
    Partial<Pick<Spec, "filter" | "limit" | "totals" | "value" | "clean">> & {
      extraFields?: readonly string[];
    },
): Spec {
  return {
    filter: "",
    limit: BREAKDOWN_LIMIT,
    totals: { operation: "DailyTotals", filter: "" },
    value: string,
    clean: truncate,
    ...input,
    fields: [...COMMON_FIELDS, `dimensions_${input.dimension}`, ...(input.extraFields ?? [])],
  };
}

export const SPECS: readonly Spec[] = [
  spec({
    dataset: "daily_paths",
    breakdown: "path",
    operation: "DailyPaths",
    dimension: "clientRequestPath",
    filter: PAGE_VIEW_FILTER,
    extraFields: PAGE_VIEW_FIELDS,
    totals: { operation: "DailyPathsTotals", filter: PAGE_VIEW_FILTER },
    clean: normalizePath,
  }),
  spec({
    dataset: "daily_countries",
    breakdown: "country",
    operation: "DailyCountries",
    dimension: "clientCountryName",
  }),
  spec({
    dataset: "daily_statuses",
    breakdown: "status",
    operation: "DailyStatuses",
    dimension: "edgeResponseStatus",
    value: integer,
  }),
  spec({
    dataset: "daily_cache",
    breakdown: "cache",
    operation: "DailyCache",
    dimension: "cacheStatus",
  }),
  spec({
    dataset: "daily_user_agents",
    breakdown: "user_agent",
    operation: "DailyUserAgents",
    dimension: "userAgent",
  }),
  spec({
    dataset: "daily_paths_404",
    breakdown: "path_404",
    operation: "DailyPaths404",
    dimension: "clientRequestPath",
    limit: ERROR_PATH_LIMIT,
    filter: "edgeResponseStatus: 404",
    extraFields: ["dimensions_edgeResponseStatus"],
    totals: undefined,
    clean: normalizePath,
  }),
  spec({
    dataset: "daily_paths_5xx",
    breakdown: "path_5xx",
    operation: "DailyPaths5xx",
    dimension: "clientRequestPath",
    limit: ERROR_PATH_LIMIT,
    filter: "edgeResponseStatus_geq: 500 edgeResponseStatus_lt: 600",
    extraFields: ["dimensions_edgeResponseStatus"],
    totals: undefined,
    clean: normalizePath,
  }),
  // R131: page views by device class and by browser family. Neither asks for the full user agent;
  // the values are stored as Cloudflare reports them.
  spec({
    dataset: "daily_device_types",
    breakdown: "device_type",
    operation: "DailyDeviceTypes",
    dimension: "clientDeviceType",
    filter: PAGE_VIEW_FILTER,
    extraFields: PAGE_VIEW_FIELDS,
    totals: { operation: "DailyDeviceTypesTotals", filter: PAGE_VIEW_FILTER },
  }),
  spec({
    dataset: "daily_browser_families",
    breakdown: "browser_family",
    operation: "DailyBrowserFamilies",
    dimension: "userAgentBrowser",
    filter: PAGE_VIEW_FILTER,
    extraFields: PAGE_VIEW_FIELDS,
    totals: { operation: "DailyBrowserFamiliesTotals", filter: PAGE_VIEW_FILTER },
  }),
];

/** The queries of a spec, for the tests. */
export function queriesOf(s: Spec): string[] {
  const queries = [breakdownQuery(s)];
  if (s.totals !== undefined) queries.push(totalsQuery(s.totals.operation, s.totals.filter));
  return queries;
}

type Asked<G> =
  | { readonly ok: true; readonly groups: readonly G[] }
  | { readonly ok: false; readonly reason: string };

export async function ask<G>(
  ctx: DatasetContext,
  label: string,
  query: string,
  extra: Record<string, unknown>,
  shape: Shape<{ viewer: { zones: { t: G[] }[] } }>,
  chunk: Chunk,
  limit: number,
  /** A reply of exactly the limit is normal for a top-N query, one at a totals limit is not. */
  fullIsTruncated: boolean,
): Promise<Asked<G>> {
  const result = await ctx.client.query({
    query,
    variables: {
      zoneTag: ctx.config.zoneTag,
      start: chunk.start.toISOString(),
      end: chunk.end.toISOString(),
      ...extra,
    },
    shape,
  });
  if (!result.ok) return { ok: false, reason: describeFailure(label, result.failure, "zone") };
  const groups = result.data.viewer.zones[0]?.t;
  if (groups === undefined)
    return { ok: false, reason: coded("V209", `${label}: data.viewer.zones[0]: missing`) };
  if (groups.length > limit || (fullIsTruncated && groups.length >= limit)) {
    return {
      ok: false,
      reason: coded("V210", `${label}: the answer reached the limit of ${limit} groups`),
    };
  }
  return { ok: true, groups };
}

interface Fetched {
  readonly rows: DailyRow[];
  readonly days: DailyDay[];
}

async function fetchDay(
  ctx: DatasetContext,
  s: Spec,
  chunk: Chunk,
): Promise<({ ok: true } & Fetched) | { ok: false; reason: string }> {
  const day = dayIso(chunk.start);
  const sites = ctx.config.sites.map((site) => site.hostname);
  let totals: Map<string, { requests: number; sampled: boolean }> | undefined;
  if (s.totals !== undefined) {
    const answer = await ask(
      ctx,
      `${s.breakdown} totals ${day}`,
      totalsQuery(s.totals.operation, s.totals.filter),
      { hosts: sites },
      groupsShape(groupShape("clientRequestHTTPHost", string)),
      chunk,
      QUERY_LIMIT,
      true,
    );
    if (!answer.ok) return answer;
    totals = new Map();
    for (const g of answer.groups) {
      const known = totals.get(g.value);
      totals.set(g.value, {
        requests: (known?.requests ?? 0) + g.count,
        sampled: (known?.sampled ?? false) || g.sampleInterval > 1,
      });
    }
  }

  const rows: DailyRow[] = [];
  const days: DailyDay[] = [];
  for (const site of sites) {
    const answer = await ask(
      ctx,
      `${s.breakdown} ${day}`,
      breakdownQuery(s),
      { host: site },
      groupsShape(groupShape(s.dimension, s.value)),
      chunk,
      s.limit,
      false,
    );
    if (!answer.ok) return answer;
    const entries: Entry[] = answer.groups.map((g) => ({
      value: s.clean(String(g.value)),
      requests: g.count,
      sampled: g.sampleInterval > 1,
    }));
    const total =
      totals === undefined ? undefined : (totals.get(site) ?? { requests: 0, sampled: false });
    const capped = capBreakdown(entries, s.limit, total);
    for (const e of capped.kept) {
      rows.push({
        site,
        day,
        other: false,
        value: e.value,
        requests: e.requests,
        sampled: e.sampled,
      });
    }
    if (capped.other !== undefined) {
      rows.push({
        site,
        day,
        other: true,
        value: "",
        requests: capped.other.requests,
        sampled: capped.other.sampled,
      });
    }
    days.push({
      site,
      day,
      total: capped.total,
      sampled: capped.sampled,
      complete: chunk.end.getTime() - chunk.start.getTime() >= DAY_MS,
    });
  }
  return { ok: true, rows, days };
}

function datasetFor(s: Spec): Dataset {
  async function run(ctx: DatasetContext): Promise<DatasetResult> {
    const found = await ctx.zoneLimits();
    if (!found.ok) {
      return { ok: false, reason: describeFailure("limits discovery", found.failure, "zone") };
    }
    const limits = found.limits;
    const unusable = usable(limits, DATASET, s.fields, ctx.now);
    if (unusable !== undefined) return { ok: false, reason: unusable };
    const oldest = oldestHour(limits, DATASET, ctx.now);
    if (oldest === undefined)
      return { ok: false, reason: coded("V214", `${DATASET} cannot be queried: no history`) };
    const sites = ctx.config.sites.map((site) => site.hostname);
    const existing = ctx.store.existingDays(
      s.breakdown,
      oldest,
      new Date(ctx.now.getTime() + DAY_MS),
    );
    const plan = planDays({
      now: ctx.now,
      oldest,
      sites,
      existing,
    });
    if (plan.chunks.length === 0) {
      return {
        ok: false,
        reason: coded("V213", "nothing to fetch: the reachable history holds no completed day"),
      };
    }
    for (const chunk of plan.chunks) {
      const refused = refusal(
        limits,
        { dataset: DATASET, fields: s.fields, start: chunk.start, end: chunk.end },
        ctx.now,
      );
      if (refused !== undefined) return { ok: false, reason: refused };
    }

    // Fetch and check every day before the first write (R16).
    const rows: DailyRow[] = [];
    const days: DailyDay[] = [];
    for (const chunk of plan.chunks) {
      const fetched = await fetchDay(ctx, s, chunk);
      if (!fetched.ok) return { ok: false, reason: fetched.reason };
      rows.push(...fetched.rows);
      days.push(...fetched.days);
    }
    // Rewritten: yesterday and today, and any day without a whole-day marker (missing or partial).
    // A day that is already whole is never changed.
    const recent = (day: string) =>
      plan.replace !== undefined &&
      day >= dayIso(plan.replace.start) &&
      day < dayIso(plan.replace.end);
    const replace = plan.chunks.flatMap((chunk) => {
      const day = dayIso(chunk.start);
      return sites
        .filter((site) => recent(day) || !existing.has(dayKey(site, day)))
        .map((site) => ({ site, day }));
    });
    const keys = new Set(replace.map((r) => dayKey(r.site, r.day)));
    const fresh = (x: { site: string; day: string }) => keys.has(dayKey(x.site, x.day));
    ctx.store.writeDaily(s.breakdown, rows.filter(fresh), days.filter(fresh), { days: replace });
    return { ok: true };
  }
  return { name: s.dataset, run };
}

export const DAILY_DATASETS: readonly Dataset[] = SPECS.map(datasetFor);
