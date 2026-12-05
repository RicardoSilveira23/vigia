import { coded } from "../errors/reason";
import { ask, interval } from "./daily";
import { planDays, truncate } from "./daily-rules";
import type { Dataset, DatasetContext, DatasetResult } from "./datasets";
import { groupsShape, integer, QUERY_LIMIT } from "./hourly";
import { describeFailure, longestPeriodMs, oldestHour, refusal, usable } from "./limits-access";
import { object, string } from "./shape";
import { dayIso, type WatchedDayRow, watchedKey } from "./store";
import {
  blocksOf,
  neededChunks,
  type Pattern,
  parsePattern,
  prefixLike,
  type StatusGroup,
  sumByClass,
} from "./watched-rules";
import { type Chunk, DAY_MS } from "./window";

// Daily request counts by status class for each configured watched path (R9), outside the limit
// of R5. One query per watched path and block of days, filtered by host and by the path, which
// goes in as a variable and is never written into the query text.
//
// The `date` dimension and the `_like` operator on this dataset were not probed; see
// docs/data-sources.md. If Cloudflare rejects either, the dataset fails visibly in the run log.

const DATASET = "httpRequestsAdaptiveGroups";
export const WATCHED_DATASET = "watched_paths";

const FIELDS = [
  "count",
  "avg_sampleInterval",
  "dimensions_clientRequestHTTPHost",
  "dimensions_requestSource",
  "dimensions_clientRequestPath",
  "dimensions_edgeResponseStatus",
  "dimensions_date",
];

function watchedQuery(operator: "clientRequestPath" | "clientRequestPath_like"): string {
  return `query WatchedPaths($zoneTag: string, $start: Time, $end: Time, $host: string, $path: string) {
  viewer {
    zones(filter: { zoneTag: $zoneTag }) {
      t: httpRequestsAdaptiveGroups(
        limit: ${QUERY_LIMIT}
        filter: {
          datetime_geq: $start
          datetime_lt: $end
          requestSource: "eyeball"
          clientRequestHTTPHost: $host
          ${operator}: $path
        }
        orderBy: [count_DESC]
      ) {
        count
        avg {
          sampleInterval
        }
        dimensions {
          date
          edgeResponseStatus
        }
      }
    }
  }
}
`;
}

export const EXACT_QUERY = watchedQuery("clientRequestPath");
export const PREFIX_QUERY = watchedQuery("clientRequestPath_like");

export const watchedGroup = object({
  count: integer,
  avg: object({ sampleInterval: interval }),
  dimensions: object({ date: string, edgeResponseStatus: integer }),
});

const DATE = /^\d{4}-\d{2}-\d{2}$/;

interface Watched {
  readonly site: string;
  /** The pattern as stored: cut to length, as every stored string (R19). */
  readonly pattern: string;
  readonly match: Pattern;
  readonly key: string;
}

type Fetched =
  | { readonly ok: true; readonly rows: WatchedDayRow[] }
  | { readonly ok: false; readonly reason: string };

/** One watched path and one block of days: one query, and a row for every day of the block. */
async function fetchBlock(
  ctx: DatasetContext,
  watched: Watched,
  block: readonly Chunk[],
): Promise<Fetched> {
  const first = block[0];
  const last = block[block.length - 1];
  if (first === undefined || last === undefined) return { ok: true, rows: [] };
  const firstDay = dayIso(first.start);
  const lastDay = dayIso(last.start);
  const exact = watched.match.kind === "exact";
  const answer = await ask(
    ctx,
    `watched paths ${firstDay}..${lastDay}`,
    exact ? EXACT_QUERY : PREFIX_QUERY,
    {
      host: watched.site,
      path: exact ? watched.match.value : prefixLike(watched.match.value),
    },
    groupsShape(watchedGroup),
    { start: first.start, end: last.end },
    QUERY_LIMIT,
    // A reply cut short at the limit is a failure: a day's counts would be incomplete.
    true,
  );
  if (!answer.ok) return answer;
  const perDay = new Map<string, StatusGroup[]>();
  for (const g of answer.groups) {
    const day = g.dimensions.date;
    if (!DATE.test(day) || day < firstDay || day > lastDay) {
      return {
        ok: false,
        reason: coded("V211", "watched paths: a group lies outside the days asked for"),
      };
    }
    const list = perDay.get(day) ?? [];
    list.push({
      status: g.dimensions.edgeResponseStatus,
      count: g.count,
      sampleInterval: g.avg.sampleInterval,
    });
    perDay.set(day, list);
  }
  // Every day gets a row, also a day without requests.
  const rows = block.map((chunk): WatchedDayRow => {
    const day = dayIso(chunk.start);
    return {
      site: watched.site,
      pattern: watched.pattern,
      day,
      ...sumByClass(perDay.get(day) ?? []),
      complete: chunk.end.getTime() - chunk.start.getTime() >= DAY_MS,
    };
  });
  return { ok: true, rows };
}

async function run(ctx: DatasetContext): Promise<DatasetResult> {
  const configured = ctx.config.watchedPaths;
  if (configured.length === 0) return { ok: true };
  const found = await ctx.zoneLimits();
  if (!found.ok)
    return { ok: false, reason: describeFailure("limits discovery", found.failure, "zone") };
  const limits = found.limits;
  const unusable = usable(limits, DATASET, FIELDS, ctx.now);
  if (unusable !== undefined) return { ok: false, reason: unusable };
  const oldest = oldestHour(limits, DATASET, ctx.now);
  if (oldest === undefined) {
    return { ok: false, reason: coded("V214", `${DATASET} cannot be queried: no history`) };
  }

  const all = new Map<string, Watched>();
  for (const w of configured) {
    const match = parsePattern(w.path);
    if (match === undefined) {
      return { ok: false, reason: coded("V217", "watchedPaths: a path holds a misplaced star") };
    }
    const pattern = truncate(w.path);
    const key = watchedKey(w.site, pattern);
    all.set(key, { site: w.site, pattern, match, key });
  }
  const watched = [...all.values()];

  const existing = ctx.store.existingWatchedDays(oldest, new Date(ctx.now.getTime() + DAY_MS));
  const plan = planDays({ now: ctx.now, oldest, sites: watched.map((w) => w.key), existing });
  if (plan.chunks.length === 0) {
    return {
      ok: false,
      reason: coded("V213", "nothing to fetch: the reachable history holds no completed day"),
    };
  }
  const longest = longestPeriodMs(limits, DATASET) ?? DAY_MS;

  // Fetch and check every block before the first write (R16).
  const rows: WatchedDayRow[] = [];
  const replace: { site: string; pattern: string; day: string }[] = [];
  for (const w of watched) {
    const needed = neededChunks({
      chunks: plan.chunks,
      replace: plan.replace,
      key: w.key,
      existing,
    });
    for (const block of blocksOf(needed, longest)) {
      const first = block[0];
      const last = block[block.length - 1];
      if (first === undefined || last === undefined) continue;
      const refused = refusal(
        limits,
        { dataset: DATASET, fields: FIELDS, start: first.start, end: last.end },
        ctx.now,
      );
      if (refused !== undefined) return { ok: false, reason: refused };
      const fetched = await fetchBlock(ctx, w, block);
      if (!fetched.ok) return { ok: false, reason: fetched.reason };
      rows.push(...fetched.rows);
    }
    for (const chunk of needed) {
      replace.push({ site: w.site, pattern: w.pattern, day: dayIso(chunk.start) });
    }
  }
  // A block can span a day that is already whole: only the needed days are written.
  const id = (r: { site: string; pattern: string; day: string }) =>
    `${watchedKey(r.site, r.pattern)}\u0000${r.day}`;
  const wanted = new Set(replace.map(id));
  ctx.store.writeWatchedPaths(
    rows.filter((r) => wanted.has(id(r))),
    { days: replace },
  );
  return { ok: true };
}

export const watchedPaths: Dataset = { name: WATCHED_DATASET, run };

export const WATCHED_DATASETS: readonly Dataset[] = [watchedPaths];
