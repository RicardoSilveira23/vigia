import type { ErrorCode } from "../errors/catalogue";
import { coded, splitCode, withoutCode } from "../errors/reason";
import { interval } from "./daily";
import {
  capBreakdown,
  type Entry,
  NONE,
  normalizePath,
  planDays,
  referrerHost,
  truncate,
} from "./daily-rules";
import type { Dataset, DatasetContext, DatasetResult } from "./datasets";
import { integer } from "./hourly";
import type { Limits } from "./limits";
import { describeFailure, oldestHour, refusal, usable } from "./limits-access";
import { array, number, object, type Shape, string } from "./shape";
import {
  type BrowserTotalsRow,
  type BrowserVitalsRow,
  type DailyDay,
  type DailyRow,
  dayIso,
  dayKey,
} from "./store";
import { type Chunk, DAY_MS, floorDay } from "./window";

// Browser analytics per site and day (R8), read through the account, for the sites that have a
// tag. Five datasets, each with its own queries, its own transaction and its own run-log entry, so
// a failure affects only that dataset:
//
// - `browser_totals`: page views and visits.
// - `browser_vitals`: the 75th percentiles of LCP, INP and CLS and of the page load time.
// - `browser_paths`, `browser_referrers`, `browser_countries`: page views by value, capped as R5.
//
// A site without a tag is skipped: no query, no row. Every query filters by the site's tag and host. Counts
// and percentiles only: no visitor, visit or address is asked for, and a referrer is kept as its
// host, never as a URL.
//
// Query budget: the breakdowns need one query per day, so a first run would send hundreds of
// queries. All five datasets share one budget per run (QUERY_BUDGET), the day totals are read once
// per run and shared, and the newest days are fetched first. When the budget is spent a dataset
// stores the days it has and says so; the days still missing are fetched in the next runs.

/** Days per query. The account allows 93; the inclusive date range stays clearly inside that. */
const BATCH_DAYS = 90;
const SECONDS_PER_DAY = 86_400;
/** Queries for all browser datasets, sites and days together in one run (300 per 5 minutes is the limit). */
export const QUERY_BUDGET = 200;
const BREAKDOWN_LIMIT = 200;
/** Queries that return one row per day: a reply at this size cannot be a complete one. */
const DAY_ROWS_LIMIT = 1000;

/**
 * The unit of Cloudflare's timing percentiles is not documented. They look like microseconds from
 * their size (docs/data-sources.md), but that is a guess, so they are stored as returned and the
 * store's column names say "unconfirmed". CLS has no unit.
 */
export const TIMING_UNIT = "microseconds, unconfirmed";

const PAGELOAD_SOURCE = "rumPageloadEventsAdaptiveGroups";
const VITALS_SOURCE = "rumWebVitalsEventsAdaptiveGroups";
const PERFORMANCE_SOURCE = "rumPerformanceEventsAdaptiveGroups";

/** Marker names in `daily_days`, and the breakdown names in `daily_breakdowns`. */
const TOTALS_MARKER = "browser_totals";
const VITALS_MARKER = "browser_vitals";
const PATHS_BREAKDOWN = "browser_path";
const REFERRERS_BREAKDOWN = "browser_referrer";
const COUNTRIES_BREAKDOWN = "browser_country";

const VARIABLES =
  "$accountTag: string, $siteTag: string, $host: string, $startDate: Date, $endDate: Date";
// Sites may share one tag, so every query filters by the site's own host as well (R8).
const FILTER = "siteTag: $siteTag, requestHost: $host, date_geq: $startDate, date_leq: $endDate";

function accountQuery(
  operation: string,
  dataset: string,
  limit: number,
  order: string,
  selection: string,
): string {
  return `query ${operation}(${VARIABLES}) {
  viewer {
    accounts(filter: { accountTag: $accountTag }) {
      t: ${dataset}(
        limit: ${limit}
        filter: { ${FILTER} }
        orderBy: [${order}]
      ) {
        ${selection}
      }
    }
  }
}
`;
}

export const TOTALS_QUERY = accountQuery(
  "BrowserTotals",
  PAGELOAD_SOURCE,
  DAY_ROWS_LIMIT,
  "date_ASC",
  `count
        avg {
          sampleInterval
        }
        sum {
          visits
        }
        dimensions {
          date
        }`,
);

// A breakdown asks for no sampling interval: its rows are flagged as sampled when the day's totals,
// which do carry it, are (R20).
function breakdownQuery(operation: string, dimension: string): string {
  return accountQuery(
    operation,
    PAGELOAD_SOURCE,
    BREAKDOWN_LIMIT,
    "count_DESC",
    `count
        dimensions {
          date
          ${dimension}
        }`,
  );
}

const BASE_FIELDS = ["count", "dimensions_date", "dimensions_siteTag"];
const TOTALS_FIELDS = [...BASE_FIELDS, "avg_sampleInterval", "sum_visits"];

interface Metric {
  readonly key: "lcp" | "inp" | "cls" | "pageLoad";
  readonly label: string;
  /** The quantile's name in the schema, and in the limits as `quantiles_<name>`. */
  readonly name: string;
  readonly source: string;
}

const METRICS: readonly Metric[] = [
  { key: "lcp", label: "LCP", name: "largestContentfulPaintP75", source: VITALS_SOURCE },
  { key: "inp", label: "INP", name: "interactionToNextPaintP75", source: VITALS_SOURCE },
  { key: "cls", label: "CLS", name: "cumulativeLayoutShiftP75", source: VITALS_SOURCE },
  { key: "pageLoad", label: "page load time", name: "pageLoadTimeP75", source: PERFORMANCE_SOURCE },
];

function quantilesQuery(
  operation: string,
  source: string,
  metrics: readonly Metric[],
  sampling: boolean,
): string {
  const avg = sampling ? "avg {\n          sampleInterval\n        }\n        " : "";
  return accountQuery(
    operation,
    source,
    DAY_ROWS_LIMIT,
    "date_ASC",
    `count
        ${avg}quantiles {
          ${metrics.map((m) => m.name).join("\n          ")}
        }
        dimensions {
          date
        }`,
  );
}

/** A percentile: a number that is not negative. */
const quantile: Shape<number> = (value, path) => {
  const parsed = number(value, path);
  if (!parsed.ok) return parsed;
  return parsed.value < 0 ? { ok: false, path, problem: "negative" } : parsed;
};

/** A day exactly as `YYYY-MM-DD`: anything else makes the whole reply malformed (R16). */
const isoDate: Shape<string> = (value, path) => {
  const parsed = string(value, path);
  if (!parsed.ok) return parsed;
  // Round-trips through Date in UTC, so 2024-13-45 is no day.
  const real =
    /^\d{4}-\d{2}-\d{2}$/.test(parsed.value) &&
    new Date(Date.parse(parsed.value)).toISOString().slice(0, 10) === parsed.value;
  return real ? parsed : { ok: false, path, problem: "type" };
};

function accountGroups<G>(item: Shape<G>) {
  return object({ viewer: object({ accounts: array(object({ t: array(item) })) }) });
}

const totalsGroup = object({
  count: integer,
  avg: object({ sampleInterval: interval }),
  sum: object({ visits: integer }),
  dimensions: object({ date: isoDate }),
});

/** Why a call gave nothing: a failure, an account that refuses the site, or a spent budget. */
interface Failed {
  readonly ok: false;
  readonly reason: string;
  readonly kind: "failed" | "unavailable" | "exhausted";
}

type Asked<G> = { readonly ok: true; readonly groups: readonly G[] } | Failed;

/** The site a query is for: its tag and its host. */
interface Who {
  readonly site: string;
  readonly tag: string;
}

/** The days a query covers, as `YYYY-MM-DD`. */
interface Span {
  readonly first: string;
  readonly last: string;
}

interface TotalsCache {
  readonly days: Map<string, DayTotal>;
  readonly fetched: Set<string>;
  failure?: Failed;
}

/** What the datasets of one run share: the query budget and the day totals already read. */
interface RunState {
  budget: number;
  readonly totals: Map<string, TotalsCache>;
}

const states = new WeakMap<DatasetContext, RunState>();

function stateOf(ctx: DatasetContext): RunState {
  let state = states.get(ctx);
  if (state === undefined) {
    state = { budget: QUERY_BUDGET, totals: new Map() };
    states.set(ctx, state);
  }
  return state;
}

async function askAccount<G>(
  ctx: DatasetContext,
  label: string,
  query: string,
  who: Who,
  span: Span,
  shape: Shape<{ viewer: { accounts: { t: G[] }[] } }>,
  limit: number,
  /** A reply of exactly the limit is normal for a top-N query, one at a totals limit is not. */
  fullIsTruncated: boolean,
): Promise<Asked<G>> {
  const state = stateOf(ctx);
  if (state.budget <= 0) {
    return {
      ok: false,
      reason: `${label}: the query budget of this run is spent`,
      kind: "exhausted",
    };
  }
  state.budget -= 1;
  const result = await ctx.client.query({
    query,
    variables: {
      accountTag: ctx.config.accountTag,
      siteTag: who.tag,
      host: who.site,
      startDate: span.first,
      endDate: span.last,
    },
    shape,
  });
  if (!result.ok) {
    const { failure } = result;
    // Only an answer that says the account has no access ("unauthorised" with no HTTP status) is
    // "unavailable" for this site (R13). Any other error, in the body or at HTTP level, is a failure.
    const unavailable = failure.status === undefined && failure.kind === "unauthorised";
    return {
      ok: false,
      reason: describeFailure(label, failure, "account"),
      kind: unavailable ? "unavailable" : "failed",
    };
  }
  const groups = result.data.viewer.accounts[0]?.t;
  if (groups === undefined) {
    return {
      ok: false,
      reason: coded("V209", `${label}: data.viewer.accounts[0]: missing`),
      kind: "failed",
    };
  }
  if (groups.length > limit || (fullIsTruncated && groups.length >= limit)) {
    return {
      ok: false,
      reason: coded("V210", `${label}: the answer reached the limit of ${limit} groups`),
      kind: "failed",
    };
  }
  return { ok: true, groups };
}

function isWholeDay(chunk: Chunk): boolean {
  return chunk.end.getTime() - chunk.start.getTime() >= DAY_MS;
}

/** Groups of days, each spanning at most `days` days, oldest first. */
function batches(chunks: readonly Chunk[], days: number): Chunk[][] {
  const out: Chunk[][] = [];
  for (const chunk of chunks) {
    const last = out[out.length - 1];
    const first = last?.[0];
    if (
      last !== undefined &&
      first !== undefined &&
      chunk.end.getTime() - first.start.getTime() <= days * DAY_MS
    ) {
      last.push(chunk);
    } else {
      out.push([chunk]);
    }
  }
  return out;
}

/** The newest batch first, so that a spent budget leaves the oldest days for the next run. */
function newestFirst(chunks: readonly Chunk[], days: number): Chunk[][] {
  return batches(chunks, days).reverse();
}

function spanOf(batch: readonly Chunk[]): Span & { readonly period: Chunk } {
  const first = batch[0] as Chunk;
  const last = batch[batch.length - 1] as Chunk;
  return {
    first: dayIso(first.start),
    last: dayIso(last.start),
    period: { start: first.start, end: last.end },
  };
}

function datesIn(span: Span): string[] {
  const out: string[] = [];
  for (let d = Date.parse(span.first); d <= Date.parse(span.last); d += DAY_MS) {
    out.push(new Date(d).toISOString().slice(0, 10));
  }
  return out;
}

/** A day of a reply must lie inside the days asked for; one outside means it is the wrong reply. */
function inSpan(day: string, span: Span): boolean {
  return day >= span.first && day <= span.last;
}

interface DayTotal {
  readonly pageViews: number;
  readonly visits: number;
  readonly sampled: boolean;
}

type TotalsResult = Failed | { readonly ok: true; readonly days: ReadonlyMap<string, DayTotal> };

/** The totals of the days of one batch: read once per run and site, then shared by the datasets. */
async function totalsFor(
  ctx: DatasetContext,
  who: Who,
  batch: readonly Chunk[],
): Promise<TotalsResult> {
  const state = stateOf(ctx);
  let cache = state.totals.get(who.site);
  if (cache === undefined) {
    cache = { days: new Map(), fetched: new Set() };
    state.totals.set(who.site, cache);
  }
  if (cache.failure !== undefined) return cache.failure;
  if (batch.some((chunk) => !cache.fetched.has(dayIso(chunk.start)))) {
    const span = spanOf(batch);
    const answer = await askAccount(
      ctx,
      `browser totals ${span.first}..${span.last}`,
      TOTALS_QUERY,
      who,
      span,
      accountGroups(totalsGroup),
      DAY_ROWS_LIMIT,
      true,
    );
    if (!answer.ok) {
      // A spent budget is no fact about the site: only a real answer is kept for the run.
      if (answer.kind !== "exhausted") cache.failure = answer;
      return answer;
    }
    const days = new Map<string, DayTotal>();
    for (const g of answer.groups) {
      const day = g.dimensions.date;
      if (!inSpan(day, span)) {
        const failed: Failed = {
          ok: false,
          reason: coded("V211", "browser totals: a group lies outside the days asked for"),
          kind: "failed",
        };
        cache.failure = failed;
        return failed;
      }
      const known = days.get(day);
      days.set(day, {
        pageViews: (known?.pageViews ?? 0) + g.count,
        visits: (known?.visits ?? 0) + g.sum.visits,
        sampled: (known?.sampled ?? false) || g.avg.sampleInterval > 1,
      });
    }
    for (const day of datesIn(span)) cache.fetched.add(day);
    for (const [day, total] of days) cache.days.set(day, total);
  }
  return { ok: true, days: cache.days };
}

/** What one site gives: its rows and markers, or why it is skipped, or why the dataset fails. */
type SiteResult<R> =
  | {
      readonly ok: true;
      readonly rows: R[];
      readonly days: DailyDay[];
      readonly notes: string[];
      /** True when the run's query budget ended before every day was fetched. */
      readonly exhausted: boolean;
    }
  | (Failed & { readonly kind: "failed" | "unavailable" });

interface Job {
  readonly site: string;
  readonly tag: string;
  readonly chunks: readonly Chunk[];
  readonly batchDays: number;
  readonly sources: readonly Source[];
}

/** The result for a site whose budget ran out: what was fetched so far. */
function partial<R>(rows: R[], days: DailyDay[], notes: string[] = []): SiteResult<R> {
  return { ok: true, rows, days, notes, exhausted: true };
}

async function totalsOfSite(ctx: DatasetContext, job: Job): Promise<SiteResult<BrowserTotalsRow>> {
  const { site } = job;
  const rows: BrowserTotalsRow[] = [];
  const days: DailyDay[] = [];
  for (const batch of newestFirst(job.chunks, job.batchDays)) {
    const answer = await totalsFor(ctx, job, batch);
    if (!answer.ok) {
      if (answer.kind === "exhausted") return partial(rows, days);
      return answer as SiteResult<BrowserTotalsRow>;
    }
    // Every day gets a marker, also a day without page views.
    for (const chunk of batch) {
      const day = dayIso(chunk.start);
      const t = answer.days.get(day) ?? { pageViews: 0, visits: 0, sampled: false };
      rows.push({ site, day, pageViews: t.pageViews, visits: t.visits, sampled: t.sampled });
      days.push({ site, day, total: t.pageViews, sampled: t.sampled, complete: isWholeDay(chunk) });
    }
  }
  return { ok: true, rows, days, notes: [], exhausted: false };
}

interface Breakdown {
  readonly name: string;
  readonly breakdown: string;
  readonly operation: string;
  readonly dimension: string;
  /** The stored value, or undefined when the value is not kept (its count falls into "other"). */
  readonly clean: (value: string) => string | undefined;
}

const emptyAsNone = (clean: (value: string) => string) => (value: string) =>
  value === "" ? NONE : clean(value);

const BREAKDOWNS: readonly Breakdown[] = [
  {
    name: "browser_paths",
    breakdown: PATHS_BREAKDOWN,
    operation: "BrowserPaths",
    dimension: "requestPath",
    clean: normalizePath,
  },
  {
    name: "browser_referrers",
    breakdown: REFERRERS_BREAKDOWN,
    operation: "BrowserReferrers",
    dimension: "refererHost",
    clean: referrerHost,
  },
  {
    name: "browser_countries",
    breakdown: COUNTRIES_BREAKDOWN,
    operation: "BrowserCountries",
    dimension: "countryName",
    clean: emptyAsNone(truncate),
  },
];

/** One site and its days: the totals give each day's sum, one query per day gives its top values. */
async function breakdownOfSite(
  ctx: DatasetContext,
  b: Breakdown,
  job: Job,
): Promise<SiteResult<DailyRow>> {
  const { site } = job;
  const query = breakdownQuery(b.operation, b.dimension);
  const shape = accountGroups(
    object({
      count: integer,
      dimensions: object({ date: isoDate, [b.dimension]: string }),
    }),
  );
  const rows: DailyRow[] = [];
  const days: DailyDay[] = [];
  for (const batch of newestFirst(job.chunks, job.batchDays)) {
    const totals = await totalsFor(ctx, job, batch);
    if (!totals.ok) {
      if (totals.kind === "exhausted") return partial(rows, days);
      return totals as SiteResult<DailyRow>;
    }
    for (const chunk of [...batch].reverse()) {
      const day = dayIso(chunk.start);
      const total = totals.days.get(day);
      const complete = isWholeDay(chunk);
      // A day without page views has nothing to break down.
      if (total === undefined || total.pageViews === 0) {
        days.push({ site, day, total: 0, sampled: false, complete });
        continue;
      }
      const answer = await askAccount(
        ctx,
        `${b.breakdown} ${day}`,
        query,
        job,
        { first: day, last: day },
        shape,
        BREAKDOWN_LIMIT,
        // The 200 most viewed values are what is asked for: a full reply is normal.
        false,
      );
      if (!answer.ok) {
        if (answer.kind === "exhausted") return partial(rows, days);
        return answer as SiteResult<DailyRow>;
      }
      const entries: Entry[] = [];
      for (const g of answer.groups) {
        if (g.dimensions.date !== day) {
          return {
            ok: false,
            reason: coded("V211", `${b.breakdown}: a group lies outside the days asked for`),
            kind: "failed",
          };
        }
        const value = b.clean(g.dimensions[b.dimension] as string);
        if (value === undefined) continue;
        entries.push({ value, requests: g.count, sampled: total.sampled });
      }
      const capped = capBreakdown(entries, BREAKDOWN_LIMIT, {
        requests: total.pageViews,
        sampled: total.sampled,
      });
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
      days.push({ site, day, total: capped.total, sampled: capped.sampled, complete });
    }
  }
  return { ok: true, rows, days, notes: [], exhausted: false };
}

interface Part {
  readonly source: string;
  readonly operation: string;
  readonly metrics: readonly Metric[];
  /** Whether the query asks for the sampling interval: when the limits list it. */
  readonly sampling: boolean;
}

interface Quantiles {
  readonly values: Map<string, number>;
  readonly sampled: boolean;
}

/** One site and a batch of days of one part's percentiles, one group per day. */
async function fetchPart(
  ctx: DatasetContext,
  part: Part,
  who: Who,
  span: Span,
): Promise<Failed | { readonly ok: true; readonly days: Map<string, Quantiles> }> {
  const quantiles = object(
    Object.fromEntries(part.metrics.map((m) => [m.name, quantile])) as Record<
      string,
      Shape<number>
    >,
  );
  const group = object({
    count: integer,
    ...(part.sampling ? { avg: object({ sampleInterval: interval }) } : {}),
    quantiles,
    dimensions: object({ date: isoDate }),
  });
  const answer = await askAccount(
    ctx,
    `browser vitals ${part.source} ${span.first}..${span.last}`,
    quantilesQuery(part.operation, part.source, part.metrics, part.sampling),
    who,
    span,
    accountGroups(group) as Shape<{ viewer: { accounts: { t: unknown[] }[] } }>,
    DAY_ROWS_LIMIT,
    true,
  );
  if (!answer.ok) return answer;
  const days = new Map<string, Quantiles>();
  for (const raw of answer.groups) {
    const g = raw as {
      avg?: { sampleInterval: number };
      quantiles: Record<string, number>;
      dimensions: { date: string };
    };
    const day = g.dimensions.date;
    if (!inSpan(day, span)) {
      return {
        ok: false,
        reason: coded("V211", "browser vitals: a group lies outside the days asked for"),
        kind: "failed",
      };
    }
    days.set(day, {
      values: new Map(Object.entries(g.quantiles)),
      sampled: (g.avg?.sampleInterval ?? 1) > 1,
    });
  }
  return { ok: true, days };
}

/**
 * One site's percentiles. A metric the limits do not offer is not in `parts` and is stored as null.
 * A query that fails fails the dataset. A part refused for the site is stored as null and noted
 * unavailable while another part answers; when every part is refused the site is skipped. A missing
 * answer is otherwise never stored as null.
 */
async function vitalsOfSite(
  ctx: DatasetContext,
  parts: readonly Part[],
  job: Job,
): Promise<SiteResult<BrowserVitalsRow>> {
  const { site } = job;
  const rows: BrowserVitalsRow[] = [];
  const days: DailyDay[] = [];
  const notes: string[] = [];
  const refused = new Set<Part>();
  for (const batch of newestFirst(job.chunks, job.batchDays)) {
    const span = spanOf(batch);
    const answers: { part: Part; days: Map<string, Quantiles> }[] = [];
    for (const part of parts) {
      if (refused.has(part)) continue;
      const answer = await fetchPart(ctx, part, job, span);
      if (!answer.ok) {
        // The batch is dropped whole: no marker is written for a day that is partly known.
        if (answer.kind === "exhausted") return partial(rows, days, notes);
        // R13: a part the account refuses is stored as null while another part still answers.
        if (answer.kind === "unavailable") {
          refused.add(part);
          const labels = part.metrics.map((m) => m.label).join(", ");
          notes.push(`${site}: ${labels} unavailable (${withoutCode(answer.reason)})`);
          continue;
        }
        return answer as SiteResult<BrowserVitalsRow>;
      }
      answers.push({ part, days: answer.days });
    }
    if (answers.length === 0) {
      return {
        ok: false,
        reason: coded("V205", `browser vitals: ${notes.join("; ")}`),
        kind: "unavailable",
      };
    }
    for (const chunk of batch) {
      const day = dayIso(chunk.start);
      const present = answers.map((a) => a.days.get(day)).filter((f) => f !== undefined);
      const complete = isWholeDay(chunk);
      // A day nothing was measured on gets a marker and no row.
      if (present.length === 0) {
        days.push({ site, day, total: 0, sampled: false, complete });
        continue;
      }
      const value = (key: Metric["key"]): number | null => {
        for (const a of answers) {
          const metric = a.part.metrics.find((m) => m.key === key);
          if (metric !== undefined) return a.days.get(day)?.values.get(metric.name) ?? null;
        }
        return null;
      };
      // Sampled when any of the vitals or page load rows of the day is.
      const sampled = present.some((p) => p.sampled);
      rows.push({
        site,
        day,
        lcpP75UsUnconfirmed: value("lcp"),
        inpP75UsUnconfirmed: value("inp"),
        clsP75: value("cls"),
        pageLoadP75UsUnconfirmed: value("pageLoad"),
        sampled,
      });
      days.push({ site, day, total: 0, sampled, complete });
    }
  }
  return { ok: true, rows, days, notes, exhausted: false };
}

interface Tagged {
  readonly site: string;
  readonly tag: string;
}

function taggedSites(config: DatasetContext["config"]): Tagged[] {
  const out: Tagged[] = [];
  for (const site of config.sites) {
    if (site.browserAnalyticsTag !== undefined) {
      out.push({ site: site.hostname, tag: site.browserAnalyticsTag });
    }
  }
  return out;
}

/**
 * The sites in a start order that moves by one every hour, so that when the budget ends early the
 * sites that starve are not always the same ones.
 */
function rotated<T>(sites: readonly T[], now: Date): T[] {
  if (sites.length === 0) return [];
  const start = Math.floor(now.getTime() / 3_600_000) % sites.length;
  return [...sites.slice(start), ...sites.slice(0, start)];
}

interface Source {
  readonly dataset: string;
  readonly fields: readonly string[];
}

/** What a dataset may ask for, given the account's limits. */
type Picked =
  | { readonly ok: true; readonly sources: readonly Source[]; readonly notes: string[] }
  | { readonly ok: false; readonly reason: string };

interface Kind<R extends { site: string; day: string }> {
  readonly name: string;
  readonly marker: string;
  readonly pick: (limits: Limits, now: Date) => Picked;
  readonly fetch: (ctx: DatasetContext, job: Job) => Promise<SiteResult<R>>;
  write(
    ctx: DatasetContext,
    rows: R[],
    days: DailyDay[],
    replace: { site: string; day: string }[],
  ): void;
}

function datasetFor<R extends { site: string; day: string }>(kind: Kind<R>): Dataset {
  async function run(ctx: DatasetContext): Promise<DatasetResult> {
    // A site without a tag is skipped; with no tagged site there is nothing to ask (R8).
    const tagged = rotated(taggedSites(ctx.config), ctx.now);
    if (tagged.length === 0) return { ok: true };

    const found = await ctx.accountLimits();
    if (!found.ok) {
      return { ok: false, reason: describeFailure("limits discovery", found.failure, "account") };
    }
    const limits = found.limits;
    // R13: a dataset or field that is unavailable is skipped, with the reason in the run log.
    const picked = kind.pick(limits, ctx.now);
    if (!picked.ok) return { ok: false, reason: picked.reason };
    // The most recent oldest day of the sources used, and one safety margin on top (oldestHour);
    // and the shortest period they allow per query, if that is shorter than BATCH_DAYS.
    let oldest: Date | undefined;
    let batchDays = BATCH_DAYS;
    for (const source of picked.sources) {
      const own = oldestHour(limits, source.dataset, ctx.now);
      if (own === undefined) {
        return {
          ok: false,
          reason: coded("V214", `${source.dataset} cannot be queried: no history`),
        };
      }
      if (oldest === undefined || own.getTime() > oldest.getTime()) oldest = own;
      const allowed = Math.floor(
        (limits[source.dataset]?.longestPeriodSeconds ?? 0) / SECONDS_PER_DAY,
      );
      batchDays = Math.min(batchDays, allowed);
    }
    if (oldest === undefined) return { ok: false, reason: coded("V215", "nothing can be queried") };
    if (batchDays < 1)
      return { ok: false, reason: coded("V215", "no dataset allows a query of one whole day") };
    const existing = ctx.store.existingDays(
      kind.marker,
      oldest,
      new Date(ctx.now.getTime() + DAY_MS),
    );
    // Each site plans its own days, so a site that gives nothing does not make the others ask for
    // their whole history again.
    const jobs: Job[] = tagged.map((t) => ({
      ...t,
      chunks: planDays({ now: ctx.now, oldest, sites: [t.site], existing }).chunks,
      batchDays,
      sources: picked.sources,
    }));
    if (jobs.every((job) => job.chunks.length === 0)) {
      return {
        ok: false,
        reason: coded("V213", "nothing to fetch: the reachable history holds no completed day"),
      };
    }
    for (const job of jobs) {
      for (const batch of batches(job.chunks, batchDays)) {
        const { period } = spanOf(batch);
        for (const source of picked.sources) {
          const refused = refusal(
            limits,
            {
              dataset: source.dataset,
              fields: source.fields,
              start: period.start,
              end: period.end,
            },
            ctx.now,
          );
          if (refused !== undefined) return { ok: false, reason: refused };
        }
      }
    }

    // Fetch and check every day before the first write (R16).
    const rows: R[] = [];
    const days: DailyDay[] = [];
    const notes = [...picked.notes];
    let exhausted = false;
    for (const job of jobs) {
      const fetched = await kind.fetch(ctx, job);
      if (!fetched.ok) {
        if (fetched.kind !== "unavailable") return { ok: false, reason: fetched.reason };
        // R13: this site is skipped and the others still count.
        notes.push(`${job.site}: unavailable (${withoutCode(fetched.reason)})`);
        continue;
      }
      rows.push(...fetched.rows);
      days.push(...fetched.days);
      notes.push(...fetched.notes);
      exhausted ||= fetched.exhausted;
    }
    if (exhausted) {
      notes.push("the query budget of this run is spent: the backfill continues next run");
    }
    // Rewritten: yesterday and today (R12), and any fetched day without a whole-day marker. A day
    // that is already whole is never changed.
    const recentFrom = dayIso(new Date(floorDay(ctx.now).getTime() - DAY_MS));
    const replace = days
      .filter((d) => d.day >= recentFrom || !existing.has(dayKey(d.site, d.day)))
      .map((d) => ({ site: d.site, day: d.day }));
    const keys = new Set(replace.map((r) => dayKey(r.site, r.day)));
    const fresh = (x: { site: string; day: string }) => keys.has(dayKey(x.site, x.day));
    kind.write(ctx, rows.filter(fresh), days.filter(fresh), replace);
    return notes.length === 0 ? { ok: true } : { ok: true, unavailable: notes };
  }
  return { name: kind.name, run };
}

function simplePick(source: string, extra: readonly string[]) {
  return (limits: Limits, now: Date): Picked => {
    const fields = [...extra];
    const unusable = usable(limits, source, fields, now);
    return unusable === undefined
      ? { ok: true, sources: [{ dataset: source, fields }], notes: [] }
      : { ok: false, reason: unusable };
  };
}

export const browserTotals: Dataset = datasetFor<BrowserTotalsRow>({
  name: "browser_totals",
  marker: TOTALS_MARKER,
  pick: simplePick(PAGELOAD_SOURCE, TOTALS_FIELDS),
  fetch: totalsOfSite,
  write: (ctx, rows, days, replace) =>
    ctx.store.writeBrowserTotals(TOTALS_MARKER, rows, days, { days: replace }),
});

function breakdownDataset(b: Breakdown): Dataset {
  return datasetFor<DailyRow>({
    name: b.name,
    marker: b.breakdown,
    pick: simplePick(PAGELOAD_SOURCE, [...TOTALS_FIELDS, `dimensions_${b.dimension}`]),
    fetch: (ctx, job) => breakdownOfSite(ctx, b, job),
    write: (ctx, rows, days, replace) =>
      ctx.store.writeDaily(b.breakdown, rows, days, { days: replace }),
  });
}

export const browserPaths: Dataset = breakdownDataset(BREAKDOWNS[0] as Breakdown);
export const browserReferrers: Dataset = breakdownDataset(BREAKDOWNS[1] as Breakdown);
export const browserCountries: Dataset = breakdownDataset(BREAKDOWNS[2] as Breakdown);

const PART_OPERATIONS: Readonly<Record<string, string>> = {
  [VITALS_SOURCE]: "BrowserVitals",
  [PERFORMANCE_SOURCE]: "BrowserPageLoad",
};

/**
 * Vitals and page load time are two datasets of Cloudflare read into one: a metric the limits do
 * not offer is left out of the query and stored as null, with the reason in the run log (R13),
 * and the others are still stored. Only when no metric can be read does the dataset fail. The page
 * load query asks for the sampling interval only when the limits list it.
 */
function pickVitals(limits: Limits, now: Date): Picked {
  const fieldsOf = new Map<string, string[]>();
  const notes: string[] = [];
  const reasons: string[] = [];
  let code: ErrorCode | undefined;
  for (const m of METRICS) {
    const sampling =
      m.source === VITALS_SOURCE ||
      limits[m.source]?.availableFields.includes("avg_sampleInterval") === true;
    const base = sampling ? [...BASE_FIELDS, "avg_sampleInterval"] : BASE_FIELDS;
    const fields = [...base, `quantiles_${m.name}`];
    const unusable = usable(limits, m.source, fields, now);
    if (unusable !== undefined) {
      // A plan refusal outranks another reason, so the stored code agrees with `isPlanRefusal`.
      const own = splitCode(unusable).code;
      if (code !== "V214") code = own ?? code;
      reasons.push(`${m.label}: ${withoutCode(unusable)}`);
      notes.push(`${m.label} unavailable: ${withoutCode(unusable)}`);
      continue;
    }
    fieldsOf.set(m.source, [...new Set([...(fieldsOf.get(m.source) ?? []), ...fields])]);
  }
  const sources = [...fieldsOf].map(([dataset, fields]) => ({ dataset, fields }));
  if (sources.length === 0) return { ok: false, reason: coded(code ?? "V214", reasons.join("; ")) };
  return { ok: true, sources, notes };
}

export const browserVitals: Dataset = datasetFor<BrowserVitalsRow>({
  name: "browser_vitals",
  marker: VITALS_MARKER,
  pick: pickVitals,
  fetch: (ctx, job) => {
    const parts: Part[] = job.sources.map((source) => ({
      source: source.dataset,
      operation: PART_OPERATIONS[source.dataset] as string,
      metrics: METRICS.filter(
        (m) => m.source === source.dataset && source.fields.includes(`quantiles_${m.name}`),
      ),
      sampling: source.fields.includes("avg_sampleInterval"),
    }));
    return vitalsOfSite(ctx, parts, job);
  },
  write: (ctx, rows, days, replace) =>
    ctx.store.writeBrowserVitals(VITALS_MARKER, rows, days, { days: replace }),
});

/** The cheap datasets come first, so that the breakdowns' day queries do not starve them. */
export const BROWSER_DATASETS: readonly Dataset[] = [
  browserTotals,
  browserVitals,
  browserPaths,
  browserReferrers,
  browserCountries,
];
