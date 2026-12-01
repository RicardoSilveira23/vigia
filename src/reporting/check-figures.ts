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
  if (window.due > 0) {
    if (unavailable("daily_statuses")) status = "unavailable";
    else {
      const found = store.checkFigures(site, window.from, window.to);
      if (found.days.length > 0) status = { days: found.days };
      blocked = found.blocked;
    }
    if (unavailable("security_rules")) blocked = "unavailable";
  }

  // Status 404 only, over the same complete days as the request total; a stored day with no 404 row counts none.
  let notFound: RangeFigures["notFound"] = status === "unavailable" ? "unavailable" : null;
  if (status !== null && status !== "unavailable") {
    const counts = new Map(
      store.valueDays(site, "status", "404", window.from, window.to).map((d) => [d.day, d.n ?? 0]),
    );
    notFound = {
      requests: status.days.reduce((n, d) => n + d.requests, 0),
      notFoundCount: status.days.reduce((n, d) => n + (counts.get(d.day) ?? 0), 0),
    };
  }

  const runNotes = store.runSummary("browser_vitals").lastSuccess?.unavailable ?? null;
  const days = window.due > 0 ? store.vitalsDays(site, window.from, window.to) : [];
  const middleOf = (id: string): { median: number } | "unavailable" | null => {
    const metric = METRICS.find((m) => m.id === id);
    if (metric === undefined) return null;
    if (unavailable("browser_vitals") || metricRefused(runNotes, site, metric.runLabel)) {
      return "unavailable";
    }
    const values: number[] = [];
    for (const d of days) {
      const stored = metric.pick(d);
      if (stored !== null) values.push(metric.convert(stored));
    }
    const middle = median(values);
    return middle === null ? null : { median: middle };
  };
  const speed = LCP === undefined ? null : middleOf(LCP.id);
  const inp = middleOf("inp");
  const cls = middleOf("cls");

  let watched: RangeFigures["watched"] = null;
  if (window.due > 0) {
    const found = store.watchedTotals(site, window.from, window.to).map((w) => ({
      pattern: w.pattern,
      requests: w.s2xx + w.s3xx + w.s4xx + w.s5xx,
      serverErrors: w.s5xx,
    }));
    if (found.length > 0) watched = { paths: found };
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

  return {
    status,
    blocked,
    speed,
    cache,
    collection: collection(store, site, range, now),
    notFound,
    inp,
    cls,
    watched,
  };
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
