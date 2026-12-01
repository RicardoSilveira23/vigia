// The Health cards: one card per check, from the rating the overview and the status line read too
// (R58, R67). Only reads.
import { hourlyTotals } from "../collection/hourly";
import { DAY_MS } from "../collection/window";
import { dayWindow } from "./breakdowns";
import { renderSparkline } from "./chart";
import {
  type Check,
  type CheckId,
  notMeasuredReason,
  type RangeFigures,
  serverErrorPeak,
  serverErrorShare,
  THRESHOLDS,
} from "./checks";
import { timeKey, timeMoment } from "./dates";
import { dueEnd } from "./due";
import { html, type SafeHtml } from "./escape";
import { renderExplain, roundBase } from "./explain";
import type { ResolvedRange } from "./range";
import type { ReportingStore } from "./read-store";
import { buildPoints, formatNumber, type Point } from "./series";
import { METRICS, median } from "./speed";
import { renderState } from "./state-mark";
import { plain, type TermKey } from "./terms";

/** A builder's caveat of each check: what its figure is taken over, for its disclosure. */
const CAVEATS: Readonly<Record<CheckId, string>> = {
  errors: "Counted over whole UTC days of the range, as a share of all requests on those days.",
  blocked: "Counted over whole UTC days of the range, as a share of all requests on those days.",
  speed: "The middle value of the daily figures over whole UTC days of the range.",
  cache: "Counted over the hourly figures of the range that have ended.",
  collection: "Counted over the hours of the range that have ended.",
};

const LCP = METRICS.find((m) => m.id === "lcp");

interface Series {
  readonly points: readonly Point[];
  /** The bucket with the lowest value, for the cache card. */
  readonly low: { readonly key: string; readonly value: number } | null;
}

function lowest(points: readonly Point[]): Series["low"] {
  let low: { key: string; value: number } | null = null;
  for (const p of points) {
    if (p.value !== null && (low === null || p.value < low.value)) {
      low = { key: p.key, value: p.value };
    }
  }
  return low;
}

/** Sums by bucket: the rows' keys cut to the length of a day or a month bucket. */
function sums(rows: readonly { key: string; value: number }[]): ReadonlyMap<string, number> {
  const out = new Map<string, number>();
  for (const r of rows) out.set(r.key, (out.get(r.key) ?? 0) + r.value);
  return out;
}

/** The series behind each card, one point per day, or per month on a long range. */
function seriesOf(
  store: ReportingStore,
  site: string,
  range: ResolvedRange,
  now: Date,
  figures: RangeFigures,
  id: CheckId,
): Series {
  const resolution = range.resolution === "month" ? "month" : "day";
  const length = resolution === "month" ? 7 : 10;
  const window = dayWindow(range, now);
  const limit = new Date(Math.min(range.end.getTime(), dueEnd(now, "hour").getTime()));
  // The span is whole days, so that daily buckets line up whatever the range start is.
  const first = new Date(Math.floor(range.start.getTime() / DAY_MS) * DAY_MS);
  const span = { start: first, end: new Date(Math.max(range.end.getTime(), first.getTime())) };
  const build = (values: ReadonlyMap<string, number>) =>
    buildPoints(span, resolution, values, new Set());
  let values = new Map<string, number>();
  if (id === "errors" && figures.status !== null && figures.status !== "unavailable") {
    const requests = sums(
      figures.status.days.map((d) => ({ key: d.day.slice(0, length), value: d.requests })),
    );
    const errors = sums(
      figures.status.days.map((d) => ({ key: d.day.slice(0, length), value: d.serverErrors })),
    );
    for (const [key, n] of requests) {
      if (n > 0) values.set(key, ((errors.get(key) ?? 0) / n) * 100);
    }
  } else if (id === "blocked" && window.due > 0) {
    const found = store.securityRuleSeries(site, window.from, window.to, length);
    // A bucket with stored days and no row blocked nothing: zero, not a gap.
    values = new Map(found.buckets.map((b) => [b.key, 0]));
    for (const [key, n] of sums(found.counts.map((c) => ({ key: c.key, value: c.requests })))) {
      values.set(key, n);
    }
  } else if (id === "speed" && LCP !== undefined && window.due > 0) {
    const days = new Map<string, number[]>();
    for (const d of store.vitalsDays(site, window.from, window.to)) {
      const stored = LCP.pick(d);
      if (stored === null) continue;
      const key = d.day.slice(0, length);
      days.set(key, [...(days.get(key) ?? []), LCP.convert(stored)]);
    }
    for (const [key, list] of days) {
      const middle = median(list);
      if (middle !== null) values.set(key, middle);
    }
  } else if (id === "cache" && limit.getTime() > range.start.getTime()) {
    for (const r of store.cacheSeries(site, range.start, limit, length)) {
      if (r.requests > 0)
        values.set(r.key, (Math.min(r.cachedRequests, r.requests) / r.requests) * 100);
    }
  } else if (id === "collection" && limit.getTime() > range.start.getTime()) {
    values = new Map(
      store.hourlySeries(site, range.start, limit, length).map((r) => [r.key, r.hours]),
    );
  }
  const points = build(values);
  return { points, low: id === "cache" ? lowest(points) : null };
}

const SERIES_LABEL: Readonly<Record<CheckId, string>> = {
  errors: `${plain("errors")} share`,
  blocked: plain("blocked"),
  speed: `${plain("speed")}, median in seconds`,
  cache: plain("cacheShare"),
  collection: plain("storedHours"),
};

function secondary(
  store: ReportingStore,
  check: Check,
  figures: RangeFigures,
  series: Series,
  noun: string,
): SafeHtml | null {
  if (check.rating === "none") return null;
  switch (check.id) {
    case "errors": {
      const peak = serverErrorPeak(figures.status);
      return peak === null ? null : html`Peak ${peak}`;
    }
    case "blocked": {
      const blocked = figures.blocked;
      if (blocked === null || blocked === "unavailable") return null;
      return html`${formatNumber(blocked.blocked)} requests stopped by security rules in the range`;
    }
    case "speed":
      return html`${plain("good")} up to ${THRESHOLDS.speed.warnSeconds} s, ${plain("bad")} above ${THRESHOLDS.speed.badSeconds} s`;
    case "cache": {
      const low = series.low;
      return low === null
        ? null
        : html`Lowest ${noun}: ${low.value.toFixed(1)}% on ${timeKey(low.key)}`;
    }
    case "collection": {
      if (figures.collection.missing > 0) {
        return figures.collection.first === null
          ? null
          : html`First hour without data: ${timeMoment(figures.collection.first)}`;
      }
      const last = store.lastSuccessfulRun(hourlyTotals.name);
      return last === null
        ? html`No successful run yet`
        : html`${plain("lastSuccess")}: ${timeMoment(last)}`;
    }
  }
}

function figureOf(check: Check, figures: RangeFigures): string {
  // The card's secondary line carries the peak, so the figure is the share alone.
  if (check.id === "errors" && check.rating !== "none") {
    return serverErrorShare(figures.status) ?? check.figure;
  }
  return check.figure;
}

/** R137: the check's share in percent, clamped to 0 to 100 like its figure; null when it has none. */
function shareOf(check: Check, figures: RangeFigures): number | null {
  if (check.rating === "none") return null;
  if (check.id === "errors") {
    const source = figures.status;
    if (source === null || source === "unavailable") return null;
    const requests = source.days.reduce((n, d) => n + d.requests, 0);
    const errors = source.days.reduce((n, d) => n + d.serverErrors, 0);
    return requests <= 0 ? null : (Math.min(errors, requests) / requests) * 100;
  }
  if (check.id === "blocked") {
    const source = figures.blocked;
    if (source === null || source === "unavailable" || source.requests <= 0) return null;
    return (Math.min(source.blocked, source.requests) / source.requests) * 100;
  }
  if (check.id === "cache") {
    const source = figures.cache;
    if (source === null || source === "unavailable" || source.requests <= 0) return null;
    return (Math.min(source.cached, source.requests) / source.requests) * 100;
  }
  return null;
}

/** R137, R153: the check's share as a count in words, or null when it has no share. */
export function shareWords(check: Check, figures: RangeFigures): string | null {
  const share = shareOf(check, figures);
  return share === null ? null : roundBase(share);
}

/** The terms a check card shows: its name, its state and whatever its lines name. */
function termsOf(check: Check, figures: RangeFigures, store: ReportingStore): TermKey[] {
  const state: Record<Check["rating"], TermKey> = {
    good: "good",
    warn: "warn",
    bad: "bad",
    none: "notMeasured",
  };
  const keys: TermKey[] = [check.id, state[check.rating]];
  if (check.rating === "none") return keys;
  // The sparkline's title and the lines of the card name these as well.
  if (check.id === "errors") keys.push("requests", "utc");
  if (check.id === "blocked") keys.push("requests", "utc");
  if (check.id === "cache") keys.push("cacheShare", "requests");
  if (check.id === "speed") keys.push("good", "bad", "utc");
  if (check.id === "collection") keys.push("storedHours");
  if (check.id === "collection") {
    keys.push("dataCollection");
    if (figures.collection.missing === 0 && store.lastSuccessfulRun(hourlyTotals.name) !== null)
      keys.push("lastSuccess");
  }
  return keys;
}

function renderCard(
  store: ReportingStore,
  site: string,
  range: ResolvedRange,
  now: Date,
  figures: RangeFigures,
  check: Check,
): SafeHtml {
  const noun = range.resolution === "month" ? "month" : "day";
  const measured = check.rating !== "none";
  const series = measured
    ? seriesOf(store, site, range, now, figures, check.id)
    : { points: [], low: null };
  const state = renderState(check.rating, check.word);
  const line = secondary(store, check, figures, series, noun);
  const reason = notMeasuredReason(check);
  const count = shareWords(check, figures);
  return html`<li class="check" id="check-${check.id}">
<h3>${check.label}</h3>
<p class="check-state">${state}</p>
<p class="check-figure">${measured ? figureOf(check, figures) : reason}</p>
${
  count === null
    ? null
    : html`<p class="check-counts">${count}</p>
`
}${line === null ? null : html`<p class="check-more">${line}</p>\n`}${check.id === "collection" ? html`<p class="check-more"><a href="/status">${plain("dataCollection")}</a></p>\n` : null}${
  measured
    ? html`<div class="check-series">${renderSparkline({ title: `${SERIES_LABEL[check.id]} per ${noun} for ${site}`, current: series.points, previous: [] })}</div>\n`
    : null
}${renderExplain(termsOf(check, figures, store), { notes: check.rating === "none" ? [] : [CAVEATS[check.id]] })}
</li>
`;
}

/** R67: one card per check, in the fixed order of the checks. */
export function renderHealthCards(
  store: ReportingStore,
  site: string,
  range: ResolvedRange,
  now: Date,
  figures: RangeFigures,
  checks: readonly Check[],
): SafeHtml {
  return html`<section id="checks">
<h2>${plain("checks")}</h2>
<ul class="checks">
${checks.map((c) => renderCard(store, site, range, now, figures, c))}</ul>
</section>`;
}
