// Reads what the five checks of one site need from the store (R58, R59). Only reads.
import { HOUR_MS } from "../collection/window";
import { datasetUnavailable, dayWindow } from "./breakdowns";
import { type Check, type RangeFigures, rateChecks } from "./checks";
import { dueEnd } from "./due";
import type { ResolvedRange } from "./range";
import type { ReportingStore } from "./read-store";
import { METRICS, median, metricRefused } from "./speed";

const LCP = METRICS.find((m) => m.id === "lcp");

/** `2026-11-03T04:00:00Z` as `2026-11-03 04:00`. */
function hourLabel(iso: string): string {
  return `${iso.slice(0, 10)} ${iso.slice(11, 16)}`;
}

function collection(
  store: ReportingStore,
  site: string,
  range: ResolvedRange,
  now: Date,
): RangeFigures["collection"] {
  // The due hours of the range, from the site's first stored hour: the hours before collection
  // began are not a collection failure, as on the status page.
  const earliest = store.earliestHour(site);
  const startMs = Math.max(range.start.getTime(), earliest === null ? 0 : Date.parse(earliest));
  const endMs = Math.min(range.end.getTime(), dueEnd(now, "hour").getTime());
  const due = Math.max(0, Math.round((endMs - startMs) / HOUR_MS));
  if (due === 0) return { missing: 0, first: null };
  const [from, to] = [new Date(startMs), new Date(endMs)];
  const missing = due - (store.hourlyTotal(site, from, to)?.hours ?? 0);
  if (missing <= 0) return { missing: 0, first: null };
  const first = store.firstMissingHour(site, from, to);
  return { missing, first: first === null ? null : hourLabel(first) };
}

/** The figures of one site for the range, each `null` when nothing is stored for it. */
export function readFigures(
  store: ReportingStore,
  site: string,
  range: ResolvedRange,
  now: Date,
): RangeFigures {
  const window = dayWindow(range, now);
  const unavailable = (dataset: string) => datasetUnavailable(store, dataset, site, true);

  let status: RangeFigures["status"] = null;
  let blocked: RangeFigures["blocked"] = null;
  let requestsOfDays = 0;
  if (window.due > 0) {
    if (unavailable("daily_statuses")) status = "unavailable";
    else {
      const found = store.checkFigures(site, window.from, window.to);
      if (found.days.length > 0) {
        requestsOfDays = found.days.reduce((n, d) => n + d.requests, 0);
        status = { days: found.days };
        if (found.blocked !== null && !unavailable("security_rules")) {
          blocked = { requests: requestsOfDays, blocked: found.blocked };
        }
      }
    }
    if (unavailable("security_rules")) blocked = "unavailable";
  }

  let speed: RangeFigures["speed"] = null;
  const runNotes = store.runSummary("browser_vitals").lastSuccess?.unavailable ?? null;
  if (
    unavailable("browser_vitals") ||
    (LCP !== undefined && metricRefused(runNotes, site, LCP.runLabel))
  ) {
    speed = "unavailable";
  } else if (window.due > 0 && LCP !== undefined) {
    const values: number[] = [];
    for (const d of store.vitalsDays(site, window.from, window.to)) {
      const stored = LCP.pick(d);
      if (stored !== null) values.push(LCP.convert(stored));
    }
    const middle = median(values);
    if (middle !== null) speed = { median: middle };
  }

  let cache: RangeFigures["cache"] = null;
  const dueHour = dueEnd(now, "hour");
  const limit = new Date(Math.min(range.end.getTime(), dueHour.getTime()));
  if (limit.getTime() > range.start.getTime()) {
    // Grouped by month: the figures are summed anyway, and this keeps the rows few.
    const rows = store.cacheSeries(site, range.start, limit, 7);
    if (rows.length > 0) {
      cache = {
        requests: rows.reduce((n, r) => n + r.requests, 0),
        cached: rows.reduce((n, r) => n + r.cachedRequests, 0),
      };
    }
  }

  return { status, blocked, speed, cache, collection: collection(store, site, range, now) };
}

/** R58: the five rated checks of one site over the range. */
export function readChecks(
  store: ReportingStore,
  site: string,
  range: ResolvedRange,
  now: Date,
): readonly Check[] {
  return rateChecks(readFigures(store, site, range, now));
}
