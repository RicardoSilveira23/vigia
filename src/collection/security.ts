import { coded } from "../errors/reason";
import { ask, interval } from "./daily";
import { capBreakdown, type Entry, normalizePath, planDays, truncate } from "./daily-rules";
import type { Dataset, DatasetContext, DatasetResult } from "./datasets";
import { groupsShape, integer } from "./hourly";
import { describeFailure, oldestHour, refusal, usable } from "./limits-access";
import { object, string } from "./shape";
import { type DailyDay, type DailyRow, dayIso, dayKey, type SecurityRuleRow } from "./store";
import { type Chunk, DAY_MS } from "./window";

// Security events per site and day (R7): two datasets, each with its own queries, its own
// transaction and its own run-log entry, so a failure affects only that dataset.
//
// - `security_rules`: requests stopped, by rule and action. The grouping gives the rule's
//   description, not its id (`ruleId` is a filter only), so the description, cut to length, is the
//   rule key. A rule's expression is never read or stored. One query per action, because `action`
//   works as a filter only.
// - `security_paths`: the 100 most blocked paths, from the edge dataset. The query's limit of 100
//   filter keeps the blocking and challenging actions only, and the action is not a dimension, so
//   one group is one path and the limit of 100 is the 100 most blocked paths.
//
// Counts only: no client address, user agent or per-event row is asked for.

/** The actions that count as "blocked or challenged". */
// The spellings are those of Cloudflare's action field. Only "block" was seen in the probe; no
// challenge occurred (docs/data-sources.md), so the other three are unverified.
export const ACTIONS = ["block", "challenge", "jschallenge", "managed_challenge"] as const;

/** Rule queries span at most this many days, so a backfill needs few queries per site. */
const BATCH_DAYS = 7;

const RULES_DATASET = "firewallEventsAdaptiveByTimeGroups";
const PATHS_DATASET = "httpRequestsAdaptiveGroups";
const PATH_LIMIT = 100;
const RULE_LIMIT = 1000;

/** Marker names in `daily_days`. */
const RULES_BREAKDOWN = "security_rule";
const PATHS_BREAKDOWN = "security_path";

const RULES_FIELDS = [
  "count",
  "avg_sampleInterval",
  "dimensions_clientRequestHTTPHost",
  "dimensions_action",
  "dimensions_date",
  "dimensions_description",
];
const PATHS_FIELDS = [
  "count",
  "avg_sampleInterval",
  "dimensions_clientRequestHTTPHost",
  "dimensions_requestSource",
  "dimensions_securityAction",
  "dimensions_clientRequestPath",
];

export const RULES_QUERY = `query SecurityRules($zoneTag: string, $start: Time, $end: Time, $host: string, $action: string) {
  viewer {
    zones(filter: { zoneTag: $zoneTag }) {
      t: firewallEventsAdaptiveByTimeGroups(
        limit: ${RULE_LIMIT}
        filter: {
          datetime_geq: $start
          datetime_lt: $end
          clientRequestHTTPHost: $host
          action: $action
        }
        orderBy: [count_DESC]
      ) {
        count
        avg {
          sampleInterval
        }
        dimensions {
          date
          description
        }
      }
    }
  }
}
`;

export const PATHS_QUERY = `query SecurityPaths($zoneTag: string, $start: Time, $end: Time, $host: string) {
  viewer {
    zones(filter: { zoneTag: $zoneTag }) {
      t: httpRequestsAdaptiveGroups(
        limit: ${PATH_LIMIT}
        filter: {
          datetime_geq: $start
          datetime_lt: $end
          requestSource: "eyeball"
          clientRequestHTTPHost: $host
          securityAction_in: [${ACTIONS.map((a) => `"${a}"`).join(", ")}]
        }
        orderBy: [count_DESC]
      ) {
        count
        avg {
          sampleInterval
        }
        dimensions {
          clientRequestPath
        }
      }
    }
  }
}
`;

const ruleGroup = object({
  count: integer,
  avg: object({ sampleInterval: interval }),
  dimensions: object({ date: string, description: string }),
});
const pathGroup = object({
  count: integer,
  avg: object({ sampleInterval: interval }),
  dimensions: object({ clientRequestPath: string }),
});

type Fetched<R> =
  | { readonly ok: true; readonly rows: R[]; readonly days: DailyDay[] }
  | { readonly ok: false; readonly reason: string };

function isWholeDay(chunk: Chunk): boolean {
  return chunk.end.getTime() - chunk.start.getTime() >= DAY_MS;
}

/** Groups of days, each spanning at most BATCH_DAYS days. */
function batches(chunks: readonly Chunk[]): Chunk[][] {
  const out: Chunk[][] = [];
  for (const chunk of chunks) {
    const last = out[out.length - 1];
    const first = last?.[0];
    if (
      last !== undefined &&
      first !== undefined &&
      chunk.end.getTime() - first.start.getTime() <= BATCH_DAYS * DAY_MS
    ) {
      last.push(chunk);
    } else {
      out.push([chunk]);
    }
  }
  return out;
}

/** One site and a few days of rule counts: one query per action over the whole batch. */
async function fetchRules(
  ctx: DatasetContext,
  chunks: readonly Chunk[],
  site: string,
): Promise<Fetched<SecurityRuleRow>> {
  const rows: SecurityRuleRow[] = [];
  const days: DailyDay[] = [];
  for (const batch of batches(chunks)) {
    const first = batch[0];
    const last = batch[batch.length - 1];
    if (first === undefined || last === undefined) continue;
    const span: Chunk = { start: first.start, end: last.end };
    const merged = new Map<string, SecurityRuleRow>();
    for (const action of ACTIONS) {
      const answer = await ask(
        ctx,
        `security rules ${dayIso(first.start)}..${dayIso(last.start)} ${action}`,
        RULES_QUERY,
        { host: site, action },
        groupsShape(ruleGroup),
        span,
        RULE_LIMIT,
        // A reply of exactly the query limit may have been cut short: that is a failure.
        true,
      );
      if (!answer.ok) return answer;
      for (const g of answer.groups) {
        const day = g.dimensions.date;
        if (!batch.some((chunk) => dayIso(chunk.start) === day)) {
          // A day inside the span that is not wanted (already stored) is skipped; one outside the
          // span is a reply that does not match the question.
          if (day >= dayIso(first.start) && day <= dayIso(last.start)) continue;
          return {
            ok: false,
            reason: coded(
              "V211",
              `security rules ${action}: a group lies outside the days asked for`,
            ),
          };
        }
        const rule = truncate(g.dimensions.description);
        const key = `${day}\u0000${action}\u0000${rule}`;
        const known = merged.get(key);
        merged.set(key, {
          site,
          day,
          rule,
          action,
          requests: (known?.requests ?? 0) + g.count,
          sampled: (known?.sampled ?? false) || g.avg.sampleInterval > 1,
        });
      }
    }
    // Every day gets a marker, also a day without events.
    for (const chunk of batch) {
      const day = dayIso(chunk.start);
      const mine = [...merged.values()].filter((r) => r.day === day);
      rows.push(...mine);
      days.push({
        site,
        day,
        total: mine.reduce((n, r) => n + r.requests, 0),
        sampled: mine.some((r) => r.sampled),
        complete: isWholeDay(chunk),
      });
    }
  }
  return { ok: true, rows, days };
}

/** One site and one day of blocked paths: the 100 with most requests after cleaning and merging. */
async function fetchPaths(
  ctx: DatasetContext,
  chunks: readonly Chunk[],
  site: string,
): Promise<Fetched<DailyRow>> {
  const rows: DailyRow[] = [];
  const days: DailyDay[] = [];
  for (const chunk of chunks) {
    const one = await fetchPathsDay(ctx, chunk, site);
    if (!one.ok) return one;
    rows.push(...one.rows);
    days.push(...one.days);
  }
  return { ok: true, rows, days };
}

async function fetchPathsDay(
  ctx: DatasetContext,
  chunk: Chunk,
  site: string,
): Promise<Fetched<DailyRow>> {
  const day = dayIso(chunk.start);
  const answer = await ask(
    ctx,
    `security paths ${day}`,
    PATHS_QUERY,
    { host: site },
    groupsShape(pathGroup),
    chunk,
    PATH_LIMIT,
    // As for the error paths: a reply of exactly the limit is normal for a top-N query.
    false,
  );
  if (!answer.ok) return answer;
  const entries: Entry[] = answer.groups.map((g) => ({
    value: normalizePath(g.dimensions.clientRequestPath),
    requests: g.count,
    sampled: g.avg.sampleInterval > 1,
  }));
  const capped = capBreakdown(entries, PATH_LIMIT);
  return {
    ok: true,
    rows: capped.kept.map((e) => ({
      site,
      day,
      other: false,
      value: e.value,
      requests: e.requests,
      sampled: e.sampled,
    })),
    days: [
      { site, day, total: capped.total, sampled: capped.sampled, complete: isWholeDay(chunk) },
    ],
  };
}

interface Kind<R extends { site: string; day: string }> {
  readonly name: string;
  readonly breakdown: string;
  /** The Cloudflare dataset queried, for the limits. */
  readonly source: string;
  readonly fields: readonly string[];
  fetch(ctx: DatasetContext, chunks: readonly Chunk[], site: string): Promise<Fetched<R>>;
  write(
    ctx: DatasetContext,
    rows: R[],
    days: DailyDay[],
    replace: { site: string; day: string }[],
  ): void;
}

function datasetFor<R extends { site: string; day: string }>(kind: Kind<R>): Dataset {
  async function run(ctx: DatasetContext): Promise<DatasetResult> {
    const found = await ctx.zoneLimits();
    if (!found.ok) {
      return { ok: false, reason: describeFailure("limits discovery", found.failure, "zone") };
    }
    const limits = found.limits;
    // R13: a dataset or field that is unavailable is skipped, with the reason in the run log.
    const unusable = usable(limits, kind.source, kind.fields, ctx.now);
    if (unusable !== undefined) return { ok: false, reason: unusable };
    const oldest = oldestHour(limits, kind.source, ctx.now);
    if (oldest === undefined) {
      return { ok: false, reason: coded("V214", `${kind.source} cannot be queried: no history`) };
    }
    const sites = ctx.config.sites.map((site) => site.hostname);
    const existing = ctx.store.existingDays(
      kind.breakdown,
      oldest,
      new Date(ctx.now.getTime() + DAY_MS),
    );
    const plan = planDays({ now: ctx.now, oldest, sites, existing });
    if (plan.chunks.length === 0) {
      return {
        ok: false,
        reason: coded("V213", "nothing to fetch: the reachable history holds no completed day"),
      };
    }
    for (const chunk of plan.chunks) {
      const refused = refusal(
        limits,
        { dataset: kind.source, fields: kind.fields, start: chunk.start, end: chunk.end },
        ctx.now,
      );
      if (refused !== undefined) return { ok: false, reason: refused };
    }

    // Fetch and check every day before the first write (R16).
    const rows: R[] = [];
    const days: DailyDay[] = [];
    for (const site of sites) {
      const fetched = await kind.fetch(ctx, plan.chunks, site);
      if (!fetched.ok) return { ok: false, reason: fetched.reason };
      rows.push(...fetched.rows);
      days.push(...fetched.days);
    }
    // Rewritten: yesterday and today (R12), and any day without a whole-day marker. A day that is
    // already whole is never changed.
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
    kind.write(ctx, rows.filter(fresh), days.filter(fresh), replace);
    return { ok: true };
  }
  return { name: kind.name, run };
}

export const securityRules: Dataset = datasetFor<SecurityRuleRow>({
  name: "security_rules",
  breakdown: RULES_BREAKDOWN,
  source: RULES_DATASET,
  fields: RULES_FIELDS,
  fetch: fetchRules,
  write: (ctx, rows, days, replace) =>
    ctx.store.writeSecurityRules(RULES_BREAKDOWN, rows, days, { days: replace }),
});

export const securityPaths: Dataset = datasetFor<DailyRow & { site: string; day: string }>({
  name: "security_paths",
  breakdown: PATHS_BREAKDOWN,
  source: PATHS_DATASET,
  fields: PATHS_FIELDS,
  fetch: fetchPaths,
  write: (ctx, rows, days, replace) =>
    ctx.store.writeDaily(PATHS_BREAKDOWN, rows, days, { days: replace }),
});

export const SECURITY_DATASETS: readonly Dataset[] = [securityRules, securityPaths];
