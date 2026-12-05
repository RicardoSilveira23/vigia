import { coded } from "../errors/reason";
import type { DatasetContext, DatasetResult } from "./datasets";
import { describeFailure, oldestHour, refusal, usable } from "./limits-access";
import { array, count, object, type Shape, string } from "./shape";
import { type HourlyRow, hourIso, hourKey } from "./store";
import { type Chunk, floorHour, HOUR_MS, planWindow } from "./window";

// Hourly totals per site (R3). Three queries per chunk, merged per (site, hour).

export const DATASET = "httpRequestsAdaptiveGroups";
export const QUERY_LIMIT = 10_000;

const DIMENSIONS_COMMON = ["dimensions_clientRequestHTTPHost", "dimensions_requestSource"];

export const TOTALS_QUERY = `query HttpHourly($zoneTag: string, $start: Time, $end: Time, $hosts: [string!]) {
  viewer {
    zones(filter: { zoneTag: $zoneTag }) {
      t: httpRequestsAdaptiveGroups(
        limit: ${QUERY_LIMIT}
        filter: { datetime_geq: $start, datetime_lt: $end, requestSource: "eyeball" clientRequestHTTPHost_in: $hosts }
        orderBy: [datetimeHour_ASC]
      ) {
        count
        sum {
          visits
          edgeResponseBytes
        }
        dimensions {
          datetimeHour
          clientRequestHTTPHost
        }
      }
    }
  }
}
`;

export const PAGE_VIEWS_QUERY = `query HttpHourlyPageviews($zoneTag: string, $start: Time, $end: Time, $hosts: [string!]) {
  viewer {
    zones(filter: { zoneTag: $zoneTag }) {
      t: httpRequestsAdaptiveGroups(
        limit: ${QUERY_LIMIT}
        filter: {
          datetime_geq: $start
          datetime_lt: $end
          requestSource: "eyeball"
          clientRequestHTTPHost_in: $hosts
          edgeResponseContentTypeName: "html"
          edgeResponseStatus_geq: 200
          edgeResponseStatus_lt: 300
        }
        orderBy: [datetimeHour_ASC]
      ) {
        count
        dimensions {
          datetimeHour
          clientRequestHTTPHost
        }
      }
    }
  }
}
`;

// The probed cache query has no hour; this one adds the hour so that cached requests can be
// stored per hour.
export const CACHE_QUERY = `query HttpHourlyCache($zoneTag: string, $start: Time, $end: Time, $hosts: [string!]) {
  viewer {
    zones(filter: { zoneTag: $zoneTag }) {
      t: httpRequestsAdaptiveGroups(
        limit: ${QUERY_LIMIT}
        filter: { datetime_geq: $start, datetime_lt: $end, requestSource: "eyeball" clientRequestHTTPHost_in: $hosts }
        orderBy: [datetimeHour_ASC]
      ) {
        count
        dimensions {
          datetimeHour
          clientRequestHTTPHost
          cacheStatus
        }
      }
    }
  }
}
`;

/** A count that is a whole number: Cloudflare's `count` is already the sampling-adjusted figure. */
export const integer: Shape<number> = (value, path) => {
  const parsed = count(value, path);
  if (!parsed.ok) return parsed;
  return Number.isInteger(parsed.value) ? parsed : { ok: false, path, problem: "type" };
};

export function groupsShape<G>(item: Shape<G>) {
  return object({ viewer: object({ zones: array(object({ t: array(item) })) }) });
}

const totalsShape = groupsShape(
  object({
    count: integer,
    sum: object({ visits: integer, edgeResponseBytes: integer }),
    dimensions: object({ datetimeHour: string, clientRequestHTTPHost: string }),
  }),
);

const pageViewsShape = groupsShape(
  object({
    count: integer,
    dimensions: object({ datetimeHour: string, clientRequestHTTPHost: string }),
  }),
);

const cacheShape = groupsShape(
  object({
    count: integer,
    dimensions: object({
      datetimeHour: string,
      clientRequestHTTPHost: string,
      cacheStatus: string,
    }),
  }),
);

type Asked<G> =
  | { readonly ok: true; readonly groups: readonly G[] }
  | { readonly ok: false; readonly reason: string };

async function ask<G>(
  ctx: DatasetContext,
  label: string,
  query: string,
  shape: Shape<{ viewer: { zones: { t: G[] }[] } }>,
  chunk: Chunk,
): Promise<Asked<G>> {
  const result = await ctx.client.query({
    query,
    variables: {
      zoneTag: ctx.config.zoneTag,
      start: chunk.start.toISOString(),
      end: chunk.end.toISOString(),
      hosts: ctx.config.sites.map((site) => site.hostname),
    },
    shape,
  });
  if (!result.ok) return { ok: false, reason: describeFailure(label, result.failure, "zone") };
  const groups = result.data.viewer.zones[0]?.t;
  if (groups === undefined)
    return { ok: false, reason: coded("V209", `${label}: data.viewer.zones[0]: missing`) };
  // A full page may have been cut short: never treat it as data.
  if (groups.length >= QUERY_LIMIT) {
    return {
      ok: false,
      reason: coded("V210", `${label}: the answer reached the limit of ${QUERY_LIMIT} groups`),
    };
  }
  return { ok: true, groups };
}

interface Tally {
  requests: number;
  pageViews: number;
  visits: number;
  bytes: number;
  cachedRequests: number;
}

/** Zero rows for every configured site and hour, filled in from the three answers. */
async function fetchChunk(
  ctx: DatasetContext,
  chunk: Chunk,
): Promise<{ ok: true; rows: HourlyRow[] } | { ok: false; reason: string }> {
  const day = chunk.start.toISOString().slice(0, 10);
  const totals = await ask(ctx, `hourly totals ${day}`, TOTALS_QUERY, totalsShape, chunk);
  if (!totals.ok) return totals;
  const pages = await ask(ctx, `page views ${day}`, PAGE_VIEWS_QUERY, pageViewsShape, chunk);
  if (!pages.ok) return pages;
  const cache = await ask(ctx, `cache status ${day}`, CACHE_QUERY, cacheShape, chunk);
  if (!cache.ok) return cache;

  const sites = ctx.config.sites.map((s) => s.hostname);
  const tallies = new Map<string, Tally>();
  const keys: { site: string; hour: string }[] = [];
  for (let h = chunk.start.getTime(); h < chunk.end.getTime(); h += HOUR_MS) {
    const hour = hourIso(new Date(h));
    for (const site of sites) {
      tallies.set(hourKey(site, hour), {
        requests: 0,
        pageViews: 0,
        visits: 0,
        bytes: 0,
        cachedRequests: 0,
      });
      keys.push({ site, hour });
    }
  }
  const find = (site: string, rawHour: string): Tally | undefined => {
    const time = new Date(rawHour);
    if (Number.isNaN(time.getTime())) return undefined;
    return tallies.get(hourKey(site, hourIso(time)));
  };
  for (const g of totals.groups) {
    const t = find(g.dimensions.clientRequestHTTPHost, g.dimensions.datetimeHour);
    if (t === undefined) continue;
    t.requests += g.count;
    t.visits += g.sum.visits;
    t.bytes += g.sum.edgeResponseBytes;
  }
  for (const g of pages.groups) {
    const t = find(g.dimensions.clientRequestHTTPHost, g.dimensions.datetimeHour);
    if (t !== undefined) t.pageViews += g.count;
  }
  for (const g of cache.groups) {
    if (g.dimensions.cacheStatus !== "hit") continue;
    const t = find(g.dimensions.clientRequestHTTPHost, g.dimensions.datetimeHour);
    if (t !== undefined) t.cachedRequests += g.count;
  }
  const rows: HourlyRow[] = [];
  for (const { site, hour } of keys) {
    const t = tallies.get(hourKey(site, hour));
    if (t !== undefined) rows.push({ site, hour, ...t });
  }
  return { ok: true, rows };
}

function fieldsFor(extra: readonly string[]): string[] {
  return ["count", "dimensions_datetimeHour", ...DIMENSIONS_COMMON, ...extra];
}

const QUERY_FIELDS: readonly (readonly string[])[] = [
  fieldsFor(["sum_visits", "sum_edgeResponseBytes"]),
  fieldsFor(["dimensions_edgeResponseContentTypeName", "dimensions_edgeResponseStatus"]),
  fieldsFor(["dimensions_cacheStatus"]),
];

async function run(ctx: DatasetContext): Promise<DatasetResult> {
  const found = await ctx.zoneLimits();
  if (!found.ok) {
    return { ok: false, reason: describeFailure("limits discovery", found.failure, "zone") };
  }
  const limits = found.limits;
  for (const fields of QUERY_FIELDS) {
    const unusable = usable(limits, DATASET, fields, ctx.now);
    if (unusable !== undefined) return { ok: false, reason: unusable };
  }
  const oldest = oldestHour(limits, DATASET, ctx.now);
  if (oldest === undefined)
    return { ok: false, reason: coded("V214", `${DATASET} cannot be queried: no history`) };
  const sites = ctx.config.sites.map((s) => s.hostname);
  const end = floorHour(ctx.now);
  const plan = planWindow({
    now: ctx.now,
    oldest,
    sites,
    existing: ctx.store.existingHourly(oldest, end),
  });
  if (plan.chunks.length === 0) {
    return {
      ok: false,
      reason: coded("V213", "nothing to fetch: the reachable history holds no completed hour"),
    };
  }

  for (const chunk of plan.chunks) {
    for (const fields of QUERY_FIELDS) {
      const refused = refusal(
        limits,
        { dataset: DATASET, fields, start: chunk.start, end: chunk.end },
        ctx.now,
      );
      if (refused !== undefined) return { ok: false, reason: refused };
    }
  }

  // Fetch and check every chunk before the first write (R16).
  const rows: HourlyRow[] = [];
  for (const chunk of plan.chunks) {
    const fetched = await fetchChunk(ctx, chunk);
    if (!fetched.ok) return { ok: false, reason: fetched.reason };
    rows.push(...fetched.rows);
  }
  ctx.store.writeHourly(
    rows,
    plan.replace === undefined
      ? undefined
      : { from: plan.replace.start, to: plan.replace.end, sites },
  );
  return { ok: true };
}

export const hourlyTotals = { name: "hourly_totals", run };
