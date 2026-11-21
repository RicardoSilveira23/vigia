// The Traffic views: the overview and a site's Traffic section (R29 to R31, R39 to R41, R43).
import { hourIso } from "../collection/store";
import { DAY_MS, HOUR_MS } from "../collection/window";
import { renderBots } from "./bots";
import { renderBreakdowns } from "./breakdowns";
import { renderChart, renderLegend, renderSparkline, renderTable, stateItems } from "./chart";
import { readFigures } from "./check-figures";
import {
  type Check,
  type Entry,
  lcpText,
  needsLook,
  type RangeFigures,
  rateChecks,
  SHOWN_ENTRIES,
  serverErrorShare,
  siteStatus,
} from "./checks";
import { dueEnd } from "./due";
import { renderErrors } from "./errors";
import { html, type SafeHtml } from "./escape";
import { type Resolution, type ResolvedRange, resolutionForDays, resolveRange } from "./range";
import type { ReportingStore, SeriesRow, TrafficFigures } from "./read-store";
import type { Query } from "./rules";
import {
  buildPoints,
  expectedHours,
  formatValue,
  type HourFigures,
  keyLength,
  NO_DATA,
  type Paired,
  type Point,
  pairedChange,
  pairHours,
} from "./series";
import { renderSpeed } from "./speed";
import { renderStateMark } from "./state-mark";
import { renderWatched, type WatchedConfig } from "./watched";

type OkQuery = Extract<Query, { ok: true }>;

export const ESTIMATE_NOTE = "Estimates are marked ~ and (estimate).";

const MEASURES = [
  { key: "visits", label: "Visits" },
  { key: "pageViews", label: "Page views" },
  { key: "requests", label: "Requests" },
] as const;

const ZONE_MEASURES = [
  { key: "requests", label: "Requests" },
  { key: "pageViews", label: "Page views" },
  { key: "uniques", label: "Uniques" },
] as const;

const RANGE_LINKS = [
  { range: "24h", label: "24 hours" },
  { range: "7d", label: "7 days" },
  { range: "30d", label: "30 days" },
  { range: "90d", label: "90 days" },
  { range: "12m", label: "12 months" },
  { range: "all", label: "All" },
] as const;

const NOUN: Readonly<Record<Resolution, string>> = { hour: "hour", day: "day", month: "month" };
const PERIOD: Readonly<Record<Resolution, string>> = {
  hour: "Hour (UTC)",
  day: "Day (UTC)",
  month: "Month (UTC)",
};

export function sitePath(site: string): string {
  return `/site/${encodeURIComponent(site.toWellFormed())}`;
}

/** The query string that keeps the range in a link; the default range needs none. */
export function rangeQuery(query: OkQuery): string {
  if (query.range === "30d") return "";
  if (query.range === "custom") return `?range=custom&from=${query.from}&to=${query.to}`;
  return `?range=${query.range}`;
}

/** R31: the ranges as links, the current one marked, and a form for custom dates. */
export function renderRangeNav(path: string, query: OkQuery): SafeHtml {
  return html`<nav aria-label="Range">
${RANGE_LINKS.map((r) => html`<a href="${path}?range=${r.range}"${query.range === r.range ? html` aria-current="page"` : null}>${r.label}</a>\n`)}</nav>
<form method="get" action="${path}">
<label>From <input type="date" name="from" value="${query.from ?? ""}" required></label>
<label>To <input type="date" name="to" value="${query.to ?? ""}" required></label>
<button type="submit">Show<span class="more"> custom range</span></button>
</form>`;
}

const SECTION_LINKS = [
  { id: "traffic", label: "Traffic" },
  { id: "pages", label: "Pages" },
  { id: "referrers", label: "Referrers" },
  { id: "countries", label: "Countries" },
  { id: "errors", label: "Errors" },
  { id: "bots", label: "Bots" },
  { id: "speed", label: "Speed" },
  { id: "watched", label: "Watched paths" },
] as const;

/** The sections of a site page as links within the page: `here` is the page's own address. */
function renderSectionNav(here: string): SafeHtml {
  return html`<nav aria-label="Sections">
${SECTION_LINKS.map((s) => html`<a href="${here}#${s.id}">${s.label}</a>\n`)}</nav>`;
}

/** The class of a summary row: the direction of its change, or why it has none. */
function changeClass(text: string, noPreceding: boolean): string {
  if (noPreceding) return "nopre";
  if (text.startsWith("+")) return "up";
  if (text.startsWith("-")) return "down";
  return /^[0-9]/.test(text) ? "flat" : "none";
}

function describeSpan(range: ResolvedRange): string {
  return `${hourIso(range.start)} up to, not including, ${hourIso(range.end)}`;
}

function series(
  title: string,
  caption: string,
  measure: string,
  resolution: Resolution,
  points: readonly Point[],
): SafeHtml {
  return html`<div class="card">
<h3>${measure}</h3>
<p class="sub">${caption.charAt(0).toUpperCase()}${caption.slice(1)}, one bar per ${NOUN[resolution]}</p>
${renderLegend([{ cls: "k-measure", label: measure }, ...stateItems(points)])}
${renderChart({
  title: `${title} per ${NOUN[resolution]}`,
  description: `Bar chart of ${caption}, one bar per ${NOUN[resolution]}. The same figures follow as a table.`,
  points,
})}
${renderTable({ caption: `${title} per ${NOUN[resolution]}`, period: PERIOD[resolution], measure, points })}
</div>
`;
}

interface SiteTraffic {
  readonly estimate: boolean;
  readonly markup: SafeHtml;
}

/** R29, R41: a percentage says when it rests on an estimate or leaves out due units. */
function markChange(text: string, estimate: boolean, partial: boolean): string {
  if (!/^[+-]?\d/.test(text)) return text;
  if (estimate) return `~${text} (${partial ? "estimate, partial" : "estimate"})`;
  return partial ? `${text} (partial)` : text;
}

interface Totals {
  readonly dueHour: Date;
  readonly dueLimit: Date;
  readonly rows: readonly SeriesRow[];
  readonly estimateDays: ReadonlySet<string>;
  readonly current: TrafficFigures | null;
  readonly previous: TrafficFigures | null;
  readonly previousEstimate: boolean;
  readonly previousIncomplete: boolean;
  readonly currentPartial: boolean;
  readonly paired: Paired;
}

/** R29, R39: what the totals, the preceding figure and the change of one site rest on. */
function readTotals(store: ReportingStore, site: string, range: ResolvedRange, now: Date): Totals {
  // The totals, the preceding figure and the change all cover the hours that are due (R29, R39):
  // the current range and the preceding one, of equal length, are cut at the same point.
  const dueHour = dueEnd(now, "hour");
  const dueLimit = new Date(Math.min(range.end.getTime(), dueHour.getTime()));
  const elapsed = Math.max(0, dueLimit.getTime() - range.start.getTime());
  const elapsedHours = elapsed / HOUR_MS;
  const dueHours = elapsedHours;
  const rows = store.hourlySeries(site, range.start, range.end, keyLength(range.resolution));
  const estimateDays = new Set(store.estimateDays(site, range.start, range.end));
  const current = elapsed > 0 ? store.hourlyTotal(site, range.start, dueLimit) : null;
  const before = range.previous === null ? null : range.previous.start;
  const beforeEnd = before === null ? null : new Date(before.getTime() + elapsed);
  const previous =
    before === null || beforeEnd === null || elapsed === 0
      ? null
      : store.hourlyTotal(site, before, beforeEnd);
  const previousEstimate =
    before !== null &&
    beforeEnd !== null &&
    previous !== null &&
    store.estimateDays(site, before, beforeEnd).length > 0;
  const previousIncomplete = previous !== null && previous.hours < elapsedHours;
  const nowHours: readonly HourFigures[] =
    dueHours > 0 ? store.hourlySeries(site, range.start, dueLimit, 20) : [];
  const thenHours: readonly HourFigures[] =
    before !== null && dueHours > 0
      ? store.hourlySeries(site, before, new Date(before.getTime() + dueHours * HOUR_MS), 20)
      : [];
  const paired = pairHours(
    nowHours,
    thenHours,
    before === null ? 0 : range.start.getTime() - before.getTime(),
    dueHours,
  );
  const currentPartial = current !== null && nowHours.length < dueHours;
  return {
    dueHour,
    dueLimit,
    rows,
    estimateDays,
    current,
    previous,
    previousEstimate,
    previousIncomplete,
    paired,
    currentPartial,
  };
}

function siteTraffic(
  store: ReportingStore,
  site: string,
  range: ResolvedRange,
  now: Date,
): SiteTraffic {
  const {
    dueHour,
    rows,
    estimateDays,
    current,
    previous,
    previousEstimate,
    previousIncomplete,
    paired,
    currentPartial,
  } = readTotals(store, site, range, now);
  let estimate = false;
  const summary: SafeHtml[] = [];
  const charts: SafeHtml[] = [];
  for (const m of MEASURES) {
    const values = new Map(rows.map((r) => [r.key, r[m.key]]));
    const hours = new Map(rows.map((r) => [r.key, r.hours]));
    const points = buildPoints(range, range.resolution, values, estimateDays, hours, dueHour);
    const total = current === null ? null : current[m.key];
    const isEstimate = total !== null && points.some((p) => p.estimate && p.value !== null);
    estimate ||= isEstimate;
    const earlier = previous === null ? null : previous[m.key];
    const none = range.previous === null ? "no preceding range" : null;
    const figure = pairedChange(paired, m.key, total !== null, earlier !== null);
    const change = markChange(figure.text, isEstimate || previousEstimate, figure.partial);
    summary.push(
      html`<tr class="${changeClass(figure.text, none !== null)}"><th scope="row">${m.label}</th><td>${formatValue(total, isEstimate, currentPartial)}</td><td>${none ?? formatValue(earlier, previousEstimate, previousIncomplete)}</td><td>${none ?? change}</td></tr>
`,
    );
    charts.push(
      series(
        `${m.label}, ${site}`,
        `${m.label.toLowerCase()} for ${site}`,
        m.label,
        range.resolution,
        points,
      ),
    );
  }
  estimate ||= previousEstimate;
  const markup = html`<div class="scroll summary">
<table>
<caption>Summary for ${site}</caption>
<thead><tr><th scope="col">Measure</th><th scope="col">This range</th><th scope="col">Preceding range</th><th scope="col">Change</th></tr></thead>
<tbody>
${summary}</tbody>
</table>
</div>
${charts}`;
  return { estimate, markup };
}

function dayOf(date: Date): string {
  return hourIso(date).slice(0, 10);
}

/**
 * R30: the whole-zone days of the range that lie before any per-site data. They start no earlier
 * than the oldest stored zone day and end today, which bounds the section whatever the range is.
 */
function zoneSection(
  store: ReportingStore,
  range: ResolvedRange,
  firstSiteDay: string | null,
  now: Date,
): SafeHtml | null {
  const afterLast = dayOf(
    new Date(Date.parse(`${dayOf(new Date(range.end.getTime() - 1))}T00:00:00Z`) + DAY_MS),
  );
  const afterToday = dayOf(new Date(Date.parse(`${dayOf(now)}T00:00:00Z`) + DAY_MS));
  let stop = firstSiteDay !== null && firstSiteDay < afterLast ? firstSiteDay : afterLast;
  if (afterToday < stop) stop = afterToday;
  let from = dayOf(range.start);
  if (stop <= from) return null;
  const earliest = store.earliestZoneDay();
  if (earliest === null) {
    return html`<section id="zone">
<h2>Whole zone, before per-site data</h2>
<p>No whole-zone data stored.</p>
</section>`;
  }
  if (earliest > from) from = earliest;
  if (stop <= from) return null;
  const span = { start: new Date(`${from}T00:00:00Z`), end: new Date(`${stop}T00:00:00Z`) };
  const rows = store.zoneSeries(from, stop);
  // R31: the section's own span sets its resolution; a day is the finest a zone figure has.
  const days = (span.end.getTime() - span.start.getTime()) / DAY_MS;
  const resolution: Resolution = resolutionForDays(days) === "month" ? "month" : "day";
  const length = resolution === "month" ? 7 : 10;
  const dueDay = dueEnd(now, "day");
  const charts = ZONE_MEASURES.map((m) => {
    const values = new Map<string, number>();
    const stored = new Map<string, number>();
    for (const r of rows) {
      const key = r.day.slice(0, length);
      values.set(key, (values.get(key) ?? 0) + r[m.key]);
      stored.set(key, (stored.get(key) ?? 0) + 24);
    }
    const points = buildPoints(span, resolution, values, new Set(), stored, dueDay);
    return series(
      `${m.label}, whole zone`,
      `${m.label.toLowerCase()} for the whole zone`,
      m.label,
      resolution,
      points,
    );
  });
  return html`<section id="zone">
<h2>Whole zone, before per-site data</h2>
<p>These totals, one per ${NOUN[resolution]}, are for the whole zone, not for one site. They cover the days from ${from} up to, not including, ${stop}, before per-site figures begin.</p>
${charts}</section>`;
}

function estimateNote(estimate: boolean): SafeHtml | null {
  return estimate ? html`<p>${ESTIMATE_NOTE}</p>\n` : null;
}

/** The oldest per-site hour of the sites, and with `all` the oldest zone day too. */
function earliestOf(
  store: ReportingStore,
  sites: readonly string[],
  withZone: boolean,
): Date | null {
  const found = sites.map((s) => store.earliestHour(s));
  if (withZone) found.push(store.earliestZoneDay());
  const present = found.filter((v): v is string => v !== null).map((v) => Date.parse(v));
  return present.length === 0 ? null : new Date(Math.min(...present));
}

function renderEntry(entry: Entry, query: OkQuery): SafeHtml {
  return html`<li><a href="${sitePath(entry.site)}${rangeQuery(query)}">${renderStateMark(entry.state, entry.check.word)}<span class="look-site">${entry.site}</span><span class="look-text">${entry.check.sentence}</span></a></li>
`;
}

/** R56, R57, R82: the checks rated warning or bad across all sites, or the line saying there are none. */
function renderNeedsLook(entries: readonly Entry[], query: OkQuery): SafeHtml {
  if (entries.length === 0) {
    return html`<section id="needs-a-look" aria-label="Attention">
<p class="calm">${renderStateMark("good", "Nothing needs a look")}</p>
</section>`;
  }
  const shown = entries.slice(0, SHOWN_ENTRIES);
  const rest = entries.slice(SHOWN_ENTRIES);
  return html`<section id="needs-a-look">
<h2>Needs a look</h2>
<ul class="looks">
${shown.map((e) => renderEntry(e, query))}</ul>
${
  rest.length === 0
    ? null
    : html`<details>
<summary>${rest.length} more</summary>
<ul class="looks">
${rest.map((e) => renderEntry(e, query))}</ul>
</details>
`
}</section>`;
}

interface SiteRow {
  readonly site: string;
  readonly estimate: boolean;
  readonly checks: readonly Check[];
  readonly markup: SafeHtml;
}

/** The buckets of a series that are over: the unfinished last one is left out of the small series. */
function finishedCount(points: readonly Point[], range: ResolvedRange, limit: Date): number {
  const open = points.findIndex(
    (p) =>
      expectedHours(p.key, range.resolution, range.start, range.end) >
      expectedHours(p.key, range.resolution, range.start, limit),
  );
  return open < 0 ? points.length : open;
}

function labelled(label: string, text: string): SafeHtml {
  return html`<span class="visually-hidden">${label}: </span>${text}`;
}

function statusCell(checks: readonly Check[]): SafeHtml {
  const status = siteStatus(checks);
  if (status.state === null) return html`${status.text}`;
  const word = { good: "Good", warn: "Warning", bad: "Bad" }[status.state];
  return html`${renderStateMark(status.state, status.text)}<span class="visually-hidden">, ${word}</span>`;
}

/** R29, R60, R61: one site as one row, one link to its page with the range kept. */
function siteRow(
  store: ReportingStore,
  site: string,
  range: ResolvedRange,
  now: Date,
  query: OkQuery,
): SiteRow {
  const t = readTotals(store, site, range, now);
  // One rating feeds the status here and the list of entries, so the two cannot disagree (R56, R60).
  const figures: RangeFigures = readFigures(store, site, range, now);
  const checks = rateChecks(figures);
  const visits = new Map(t.rows.map((r) => [r.key, r.visits]));
  const hours = new Map(t.rows.map((r) => [r.key, r.hours]));
  const points = buildPoints(range, range.resolution, visits, t.estimateDays, hours, t.dueHour);
  const estimate = t.current !== null && points.some((p) => p.estimate && p.value !== null);
  const none = range.previous === null ? "no preceding range" : null;
  const earlier = t.previous === null ? null : t.previous.visits;
  const figure = pairedChange(t.paired, "visits", t.current !== null, earlier !== null);
  const change = markChange(figure.text, estimate || t.previousEstimate, figure.partial);
  const previousPoints =
    range.previous === null
      ? []
      : buildPoints(
          range.previous,
          range.resolution,
          new Map(
            store
              .hourlySeries(
                site,
                range.previous.start,
                range.previous.end,
                keyLength(range.resolution),
              )
              .map((r) => [r.key, r.visits]),
          ),
          new Set(),
        );
  const count = finishedCount(points, range, t.dueLimit);
  const spark = renderSparkline({
    title: `Visits per ${NOUN[range.resolution]} for ${site}`,
    current: points.slice(0, count),
    previous: previousPoints.slice(0, count),
  });
  const total = (key: "visits" | "pageViews" | "requests") =>
    formatValue(t.current === null ? null : t.current[key], estimate, t.currentPartial);
  const errorShare = serverErrorShare(figures.status);
  const lcp =
    figures.speed === null || figures.speed === "unavailable"
      ? NO_DATA
      : lcpText(figures.speed.median);
  const markup = html`<li><a class="site-row" href="${sitePath(site)}${rangeQuery(query)}">
<span class="c-name">${site}</span>
<span class="c-status">${statusCell(checks)}</span>
<span class="c-visits">${labelled("Visits", total("visits"))}${none === null && earlier !== null ? html` <span class="prev">was ${formatValue(earlier, t.previousEstimate, t.previousIncomplete)}</span>` : null}</span>
<span class="c-change ${changeClass(figure.text, none !== null)}">${labelled("Change", none ?? change)}</span>
<span class="c-series">${spark}</span>
<span class="c-pv">${labelled("Page views", total("pageViews"))}</span>
<span class="c-req">${labelled("Requests", total("requests"))}</span>
<span class="c-err">${labelled("5xx share", errorShare ?? NO_DATA)}</span>
<span class="c-lcp">${labelled("LCP", lcp)}</span>
</a></li>
`;
  return { site, estimate: estimate || t.previousEstimate, checks, markup };
}

/** One line: the dates of the range and of the one before it; hourly ranges also give the hour. */
function rangeDates(range: ResolvedRange): string {
  const hourly = range.resolution === "hour";
  const label = (date: Date) =>
    hourly ? `${hourIso(date).slice(0, 10)} ${hourIso(date).slice(11, 16)}` : dayOf(date);
  const last = hourly ? HOUR_MS : 1;
  const span = (r: { start: Date; end: Date }) =>
    `${label(r.start)} to ${label(new Date(r.end.getTime() - last))}`;
  const before = range.previous === null ? "no preceding range" : span(range.previous);
  return `${span(range)} (UTC), against ${before}`;
}

export function renderOverview(
  store: ReportingStore,
  sites: readonly string[],
  query: OkQuery,
  now: Date,
): { readonly main: SafeHtml; readonly script: boolean } {
  const range = resolveRange(
    query,
    now,
    query.range === "all" || query.range === "custom" ? earliestOf(store, sites, true) : null,
  );
  const firstSite = earliestOf(store, sites, false);
  const rows = sites.map((site) => siteRow(store, site, range, now, query));
  const zone = zoneSection(store, range, firstSite === null ? null : dayOf(firstSite), now);
  const estimate = rows.some((r) => r.estimate);
  const looks = needsLook(rows.map((r) => ({ site: r.site, checks: r.checks })));
  const main = html`<h1>All sites</h1>
<p class="dates">${rangeDates(range)}</p>
${renderRangeNav("/", query)}
${renderNeedsLook(looks, query)}
${estimateNote(estimate)}${
  rows.length === 0
    ? null
    : html`<section id="sites">
<h2>Sites</h2>
<ul class="sites">
<li class="site-head" aria-hidden="true"><span class="c-name">Site</span><span class="c-status">Status</span><span class="c-visits">Visits</span><span class="c-change">Change</span><span class="c-series">Visits per ${NOUN[range.resolution]}</span><span class="c-pv">Page views</span><span class="c-req">Requests</span><span class="c-err">5xx</span><span class="c-lcp">LCP</span></li>
${rows.map((r) => r.markup)}</ul>
</section>
`
}${zone}
<p><a href="/status">Collection status</a></p>`;
  return { main, script: true };
}

export function renderSiteTraffic(
  store: ReportingStore,
  site: string,
  query: OkQuery,
  now: Date,
  rangeText: string,
  watchedPaths: readonly WatchedConfig[] = [],
): { readonly main: SafeHtml; readonly script: boolean } {
  const range = resolveRange(
    query,
    now,
    query.range === "all" || query.range === "custom" ? earliestOf(store, [site], false) : null,
  );
  const traffic = siteTraffic(store, site, range, now);
  const breakdowns = renderBreakdowns(store, site, range, now);
  const errors = renderErrors(store, site, range, now);
  const bots = renderBots(store, site, range, now);
  const speed = renderSpeed(store, site, range, now);
  const watched = renderWatched(store, site, range, now, watchedPaths);
  const main = html`<h1>${site}</h1>
<p>Range: ${rangeText}</p>
<p>Showing ${describeSpan(range)}, one point per ${NOUN[range.resolution]}.</p>
${renderRangeNav(sitePath(site), query)}
${renderSectionNav(`${sitePath(site)}${rangeQuery(query)}`)}
${estimateNote(traffic.estimate || breakdowns.estimate || errors.estimate || bots.estimate || speed.estimate || watched.estimate)}<section id="traffic">
<h2>Traffic</h2>
${traffic.markup}</section>
${breakdowns.markup}
${errors.markup}
${bots.markup}
${speed.markup}
${watched.markup}`;
  return { main, script: true };
}
