import { coded } from "../errors/reason";
import type { Dataset, DatasetContext, DatasetResult } from "./datasets";
import { groupsShape, integer } from "./hourly";
import { describeFailure, oldestHour, refusal, usable } from "./limits-access";
import { object, string } from "./shape";
import { dayIso, type ZoneDailyRow } from "./store";
import { DAY_MS, floorDay } from "./window";
import { firstDay, neededDays, type ZoneTotals, zoneRows } from "./zone-daily-rules";

// Daily totals for the whole zone (R10): one query per run, from the oldest day still needed, into
// a table of its own. The roll-up has no hostname, so nothing here belongs to a site.

const DATASET = "httpRequests1dGroups";
export const ZONE_DAILY_DATASET = "zone_daily";
export const ZONE_DAILY_LIMIT = 400;

const FIELDS = [
  "dimensions_date",
  "sum_requests",
  "sum_pageViews",
  "sum_bytes",
  "sum_cachedRequests",
  "sum_cachedBytes",
  "sum_threats",
  "uniq_uniques",
];

export const ZONE_DAILY_QUERY = `query ZoneDaily($zoneTag: string, $startDate: Date) {
  viewer {
    zones(filter: { zoneTag: $zoneTag }) {
      t: httpRequests1dGroups(limit: ${ZONE_DAILY_LIMIT}, filter: { date_geq: $startDate }, orderBy: [date_ASC]) {
        dimensions {
          date
        }
        sum {
          requests
          pageViews
          bytes
          cachedRequests
          cachedBytes
          threats
        }
        uniq {
          uniques
        }
      }
    }
  }
}
`;

export const zoneDailyGroup = object({
  dimensions: object({ date: string }),
  sum: object({
    requests: integer,
    pageViews: integer,
    bytes: integer,
    cachedRequests: integer,
    cachedBytes: integer,
    threats: integer,
  }),
  uniq: object({ uniques: integer }),
});

const DATE = /^\d{4}-\d{2}-\d{2}$/;

async function run(ctx: DatasetContext): Promise<DatasetResult> {
  const found = await ctx.zoneLimits();
  if (!found.ok)
    return { ok: false, reason: describeFailure("limits discovery", found.failure, "zone") };
  const limits = found.limits;
  const unusable = usable(limits, DATASET, FIELDS, ctx.now);
  if (unusable !== undefined) return { ok: false, reason: unusable };
  const oldest = oldestHour(limits, DATASET, ctx.now);
  if (oldest === undefined)
    return { ok: false, reason: coded("V214", `${DATASET} cannot be queried: no history`) };

  const first = firstDay(oldest, ctx.now);
  const today = dayIso(ctx.now);
  const complete = ctx.store.existingZoneDays(
    first,
    new Date(floorDay(ctx.now).getTime() + DAY_MS),
  );
  const needed = neededDays({ first, now: ctx.now, complete });
  const start = needed[0];
  if (start === undefined) return { ok: true };
  const startAt = new Date(`${start}T00:00:00.000Z`);

  const refused = refusal(
    limits,
    { dataset: DATASET, fields: FIELDS, start: startAt, end: ctx.now },
    ctx.now,
  );
  if (refused !== undefined) return { ok: false, reason: refused };
  // The query declares two variables only: the shared helper would also send a time range.
  const label = `zone daily ${start}..${today}`;
  const result = await ctx.client.query({
    query: ZONE_DAILY_QUERY,
    variables: { zoneTag: ctx.config.zoneTag, startDate: start },
    shape: groupsShape(zoneDailyGroup),
  });
  if (!result.ok) return { ok: false, reason: describeFailure(label, result.failure, "zone") };
  const groups = result.data.viewer.zones[0]?.t;
  if (groups === undefined)
    return { ok: false, reason: coded("V209", `${label}: data.viewer.zones[0]: missing`) };
  // A reply cut short at the limit is a failure: the newest days would be missing.
  if (groups.length >= ZONE_DAILY_LIMIT) {
    return {
      ok: false,
      reason: coded("V210", `${label}: the answer reached the limit of ${ZONE_DAILY_LIMIT} groups`),
    };
  }

  const returned = new Map<string, ZoneTotals>();
  for (const g of groups) {
    const day = g.dimensions.date;
    // A day after today is one the run began before: it was not asked for, so it is left out.
    if (DATE.test(day) && day > today) continue;
    if (!DATE.test(day) || dayIso(new Date(`${day}T00:00:00.000Z`)) !== day || day < start) {
      return {
        ok: false,
        reason: coded("V211", "zone daily: a group lies outside the days asked for"),
      };
    }
    if (returned.has(day))
      return { ok: false, reason: coded("V212", "zone daily: a day appears twice") };
    returned.set(day, {
      requests: g.sum.requests,
      pageViews: g.sum.pageViews,
      bytes: g.sum.bytes,
      cachedRequests: g.sum.cachedRequests,
      uniques: g.uniq.uniques,
    });
  }
  const rows: ZoneDailyRow[] = zoneRows({ needed, returned, today });
  // Only the needed days are written: a whole day already stored is never touched.
  ctx.store.writeZoneDaily(
    rows,
    rows.map((r) => r.day),
  );
  return { ok: true };
}

export const zoneDaily: Dataset = { name: ZONE_DAILY_DATASET, run };

export const ZONE_DAILY_DATASETS: readonly Dataset[] = [zoneDaily];
