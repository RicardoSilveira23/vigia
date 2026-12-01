// The Traffic views: the overview and a site's Traffic section (R29 to R31, R39 to R41, R43).
import { hourIso } from "../collection/store";
import { DAY_MS, floorHour, HOUR_MS } from "../collection/window";
import { renderBanner } from "./banner";
import { dayWindow, PAGES_SPEC } from "./breakdowns";
import { renderChange } from "./change-mark";
import {
  lineItems,
  peakOf,
  renderChart,
  renderChartCard,
  renderComparisonTable,
  renderLegend,
  renderLineChart,
  renderSparkline,
  renderTable,
  soFarText,
  stateItems,
} from "./chart";
import { readFigures } from "./check-figures";
import {
  bannerEntries,
  type Check,
  type Entry,
  type RangeFigures,
  rateChecks,
  SHOWN_ENTRIES,
  STATE_WORD,
  siteStatus,
} from "./checks";
import { daySpan, momentSpan, timeAs, timeDayShort } from "./dates";
import { dueEnd } from "./due";
import { html, type SafeHtml } from "./escape";
import { shareWords } from "./health";
import { brand, themeButton } from "./layout";
import {
  candidates,
  compareSite,
  estimateOf,
  largestChanges,
  markedChange,
  partialOf,
  SHOWN_CHANGES,
  type SiteComparison,
} from "./path-changes";
import {
  type Direction,
  type RangeTarget,
  type Resolution,
  type ResolvedRange,
  resolutionForDays,
  resolveRange,
  stepRange,
} from "./range";
import {
  compareBytes,
  type ReportingStore,
  type SeriesRow,
  type TrafficFigures,
} from "./read-store";
import { renderRowTrend, type TrendUnit, trendUnit } from "./row-trend";
import {
  DEFAULT_MEASURE,
  DEFAULT_TAB,
  isPagePath,
  type MeasureName,
  type Query,
  type TabName,
} from "./rules";
import {
  buildPoints,
  type ChangeValue,
  changeValue,
  finishedCount,
  formatNumber,
  formatPointWith,
  formatValue,
  type HourFigures,
  keyLength,
  type MeasureKey,
  NO_DATA,
  type Paired,
  type Point,
  pairedChange,
  pairHours,
} from "./series";
import { formatBytes } from "./speed";
import { renderStateShape } from "./state-mark";
import { periodHead, plain, type TermKey } from "./terms";

type OkQuery = Extract<Query, { ok: true }>;

export const ESTIMATE_NOTE = "Estimates are marked ~ and (estimate).";

/** R65: the four tiles, in order. `name` is the measure in the address, `key` the figure it reads. */
const TILES: readonly {
  readonly name: MeasureName;
  readonly key: MeasureKey;
  readonly label: string;
  /** The entry of the table of terms that names it. */
  readonly term: TermKey;
  /** What one unit is called in the readout line; bytes carry their unit in the figure. */
  readonly noun: string;
}[] = [
  { name: "visits", key: "visits", label: plain("visits"), term: "visits", noun: "visits" },
  {
    name: "views",
    key: "pageViews",
    label: plain("pageViews"),
    term: "pageViews",
    noun: "page views",
  },
  {
    name: "requests",
    key: "requests",
    label: plain("requests"),
    term: "requests",
    noun: "requests",
  },
  { name: "bytes", key: "bytes", label: plain("bytes"), term: "bytes", noun: "" },
];

const ZONE_MEASURES = [
  { key: "requests", label: plain("requests"), term: "requests" },
  { key: "pageViews", label: plain("pageViews"), term: "pageViews" },
  { key: "uniques", label: plain("uniques"), term: "uniques" },
] as const satisfies readonly {
  readonly key: string;
  readonly label: string;
  readonly term: TermKey;
}[];

/** The named ranges of the range choice: "Last 30 days" ends now, "30 days" ends on an end day. */
const RANGE_LINKS = [
  { range: "24h", label: "24 hours", last: "Last 24 hours" },
  { range: "7d", label: "7 days", last: "Last 7 days" },
  { range: "30d", label: "30 days", last: "Last 30 days" },
  { range: "90d", label: "90 days", last: "Last 90 days" },
  { range: "12m", label: "12 months", last: "Last 12 months" },
  { range: "all", label: "All", last: "All" },
] as const;

export const NOUN: Readonly<Record<Resolution, string>> = {
  hour: "hour",
  day: "day",
  month: "month",
};
const PERIOD: Readonly<Record<Resolution, string>> = {
  hour: periodHead("hour"),
  day: periodHead("day"),
  month: periodHead("month"),
};

export function sitePath(site: string): string {
  return `/site/${encodeURIComponent(site.toWellFormed())}`;
}

function rangeParams(query: RangeTarget): string[] {
  if (query.range === "custom") return ["range=custom", `from=${query.from}`, `to=${query.to}`];
  // An end day needs its range written out, whatever the range is.
  if (query.end !== undefined) return [`range=${query.range}`, `end=${query.end}`];
  return query.range === "30d" ? [] : [`range=${query.range}`];
}

/** The query string that keeps the range and the measure in a link; defaults need none. */
export function rangeQuery(query: OkQuery): string {
  const params = rangeParams(query);
  if (query.measure !== DEFAULT_MEASURE) params.push(`measure=${query.measure}`);
  return params.length === 0 ? "" : `?${params.join("&")}`;
}

/**
 * R72: the address of a tab of a site with the range, the measure and the path kept; a default
 * tab or measure adds no parameter. `measure` names another measure for a tile link. A path goes
 * with the Traffic tab and no measure only (R54), so any other link drops it; `page` names another.
 */
export function tabHref(
  path: string,
  query: OkQuery,
  tab: TabName,
  measure: MeasureName = query.measure,
  range: RangeTarget = query,
  page: string | undefined = query.page,
): string {
  const params = rangeParams(range);
  if (tab !== DEFAULT_TAB) params.push(`tab=${tab}`);
  if (measure !== DEFAULT_MEASURE) params.push(`measure=${measure}`);
  if (page !== undefined && tab === DEFAULT_TAB && measure === DEFAULT_MEASURE) {
    params.push(`page=${encodeURIComponent(page.toWellFormed())}`);
  }
  // R165: the order of the Pages list is kept by every link that stays on that tab.
  if (tab === "pages" && page === undefined && query.order === "changed")
    params.push("order=changed");
  return params.length === 0 ? path : `${path}?${params.join("&")}`;
}

/** R70, R71: a link to the earlier or later period, or the same element without an address. */
function renderStep(
  direction: Direction,
  path: string,
  query: OkQuery,
  tab: TabName,
  now: Date,
  earliest: Date | null,
): SafeHtml {
  const label = direction === "earlier" ? "Earlier period" : "Later period";
  const arrow = html`<svg viewBox="0 0 20 20" width="20" height="20" aria-hidden="true" focusable="false"><path d="${direction === "earlier" ? "M12 4 6 10l6 6" : "M8 4l6 6-6 6"}"/></svg><span class="visually-hidden">${label}</span>`;
  const target = stepRange(query, now, direction, earliest);
  if (target === null) {
    return html`<a class="step ${direction}" aria-disabled="true">${arrow}</a>
`;
  }
  return html`<a class="step ${direction}" href="${tabHref(path, query, tab, query.measure, target)}">${arrow}</a>
`;
}

/** R152: the presets of the header, without "All" (which the menu below 700 px still offers). */
const PRESETS = RANGE_LINKS.filter((r) => r.range !== "all");

/** The short names the segmented control shows; the link's accessible name is the long one. */
const SHORT: Readonly<Record<string, string>> = {
  "24h": "24h",
  "7d": "7d",
  "30d": "30d",
  "90d": "90d",
  "12m": "12m",
};

const CARET = html`<svg class="caret" viewBox="0 0 12 12" width="12" height="12" aria-hidden="true" focusable="false"><path d="M3 4.5l3 3 3-3"/></svg>`;

function presetTarget(range: string): RangeTarget {
  return { range: range as RangeTarget["range"], from: undefined, to: undefined, end: undefined };
}

/** R152: the dates of the range alone, without years ("27 Oct to 25 Nov"), for the phone's range button. */
function rangeDatesShort(range: ResolvedRange): SafeHtml {
  return html`${timeDayShort(dayOf(range.start))} to ${timeDayShort(dayOf(new Date(range.end.getTime() - 1)))}`;
}

/**
 * R152: the site switcher, a form that goes to the chosen site with the range and the tab kept. It
 * is a select with no box of its own; the button is for pages without script, and with script a
 * change submits the form.
 */
export function renderSiteSwitcher(
  site: string,
  sites: readonly string[],
  query: OkQuery,
  tab: TabName,
): SafeHtml {
  const kept = [
    ...rangeParams(query),
    ...(tab === DEFAULT_TAB ? [] : [`tab=${tab}`]),
    ...(query.measure === DEFAULT_MEASURE ? [] : [`measure=${query.measure}`]),
  ];
  return html`<form class="switcher" method="get" action="${sitePath(site)}">
${kept.map((param) => {
  const [name = "", value = ""] = param.split("=");
  return html`<input type="hidden" name="${name}" value="${value}">
`;
})}<span class="pick"><select name="site" aria-label="Site">
${sites.map(
  (s) => html`<option value="${s}"${s === site ? html` selected` : null}>${s}</option>
`,
)}</select>${CARET}</span>
<button type="submit">Show</button>
</form>`;
}

/**
 * R31, R70, R72, R76, R152: the earlier and later links around the range. From 700 px the five
 * presets are a segmented control between them; below it one button (a disclosure that works
 * without script) names the range, with its dates under it on a site page, and opens the named
 * ranges as links. The steps keep the tab and the measure and drop the end day. `earliest` is the
 * oldest stored hour or day the page can show.
 */
export function renderRangeNav(
  path: string,
  query: OkQuery,
  tab: TabName,
  now: Date,
  earliest: Date | null,
  range: ResolvedRange,
  where: "overview" | "site",
): SafeHtml {
  const ending = query.end !== undefined;
  const named = RANGE_LINKS.find((r) => r.range === query.range);
  const name =
    named === undefined ? "Custom" : where === "site" && !ending ? named.last : named.label;
  const link = (r: (typeof RANGE_LINKS)[number], text: string | null) =>
    html`<a href="${tabHref(path, query, tab, query.measure, presetTarget(r.range))}"${text === null ? null : html` aria-label="${r.label}"`}${query.range === r.range ? html` aria-current="true"` : null}>${text ?? r.label}</a>
`;
  return html`<div class="range-control ${where}">
<nav aria-label="Range">
${renderStep("earlier", path, query, tab, now, earliest)}<div class="presets" role="group" aria-label="Presets">
${PRESETS.map((r) => link(r, SHORT[r.range] ?? r.label))}</div>
<details class="range-menu">
<summary><span class="range-name">${name}${CARET}</span>${where === "site" ? html`<span class="range-dates">${rangeDatesShort(range)}</span>` : null}</summary>
<ul>
${RANGE_LINKS.map(
  (r) => html`<li>${link(r, null)}</li>
`,
)}</ul>
</details>
${renderStep("later", path, query, tab, now, earliest)}</nav>
</div>`;
}

function series(
  title: string,
  caption: string,
  measure: string,
  resolution: Resolution,
  points: readonly Point[],
  term: TermKey,
  note: string | SafeHtml,
): SafeHtml {
  return html`${renderChartCard({
    heading: html`<h3>${measure}</h3>
<p>${caption.charAt(0).toUpperCase()}${caption.slice(1)}, one bar per ${NOUN[resolution]}</p>
`,
    readout: peakOf(points),
    chart: renderChart({
      title: `${title} per ${NOUN[resolution]}`,
      description: `Bar chart of ${caption}, one bar per ${NOUN[resolution]}. The same figures follow as a table.`,
      points,
    }),
    legend: html`${renderLegend([{ cls: "k-measure", label: measure }, ...stateItems(points)])}
`,
    table: renderTable({
      caption: `${title} per ${NOUN[resolution]}`,
      period: PERIOD[resolution],
      measure,
      points,
    }),
    explain: { terms: [term, "zoneSection", "utc"], notes: [note] },
  })}
`;
}

interface Totals {
  readonly dueHour: Date;
  readonly dueLimit: Date;
  /** Where the buckets that are over end: every hour up to the current one has ended. */
  readonly overLimit: Date;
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
  const overLimit = new Date(Math.min(range.end.getTime(), floorHour(now).getTime()));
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
    overLimit,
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
<h2>${plain("zoneSection")}</h2>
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
      m.term,
      html`These totals, one per ${NOUN[resolution]}, are for the whole zone, not for one site. They cover the days ${daySpan(from, dayOf(new Date(Date.parse(`${stop}T00:00:00Z`) - DAY_MS)))}, before per-site figures begin.`,
    );
  });
  return html`<section id="zone">
<h2>${plain("zoneSection")}</h2>
${charts}</section>`;
}

export function estimateNote(estimate: boolean): SafeHtml | null {
  return estimate ? html`<p>${ESTIMATE_NOTE}</p>\n` : null;
}

/** The oldest per-site hour of the sites, and with `all` the oldest zone day too. */
export function earliestOf(
  store: ReportingStore,
  sites: readonly string[],
  withZone: boolean,
): Date | null {
  const found = sites.map((s) => store.earliestHour(s));
  if (withZone) found.push(store.earliestZoneDay());
  const present = found.filter((v): v is string => v !== null).map((v) => Date.parse(v));
  return present.length === 0 ? null : new Date(Math.min(...present));
}

const NEEDS_A_LOOK = "Needs a look";

/** R153: the banners of the overview: one per site with a warning or bad check, at most three, the rest behind a disclosure naming their count (R82); none when no check needs a look. */
function renderBanners(
  entries: readonly (Entry & { readonly count: string | null })[],
  query: OkQuery,
): SafeHtml | null {
  if (entries.length === 0) return null;
  const one = (e: Entry & { readonly count: string | null }) =>
    html`<li>${renderBanner({ ...e, title: NEEDS_A_LOOK, href: tabHref(sitePath(e.site), query, "health") })}</li>
`;
  const shown = entries.slice(0, SHOWN_ENTRIES);
  const rest = entries.slice(SHOWN_ENTRIES);
  return html`<section id="banners" aria-label="Attention">
<ul class="looks">
${shown.map(one)}</ul>
${
  rest.length === 0
    ? null
    : html`<details>
<summary>${rest.length} more</summary>
<ul class="looks">
${rest.map(one)}</ul>
</details>
`
}</section>
`;
}

interface SiteRow {
  readonly site: string;
  readonly estimate: boolean;
  readonly checks: readonly Check[];
  /** R137, R153: the share of the site's worst check in words, for its banner. */
  readonly count: (check: Check) => string | null;
  readonly markup: SafeHtml;
  /** R155: the figure the rows are sorted by; a site with no figure sorts as zero. */
  readonly visits: number;
  /** R154: what the totals above the rows add up. */
  readonly totals: {
    readonly t: Totals;
    readonly estimate: boolean;
  };
}

function labelled(label: string, text: string | SafeHtml): SafeHtml {
  return html`<span class="visually-hidden">${label}: </span>${text}`;
}

/** R150: the state as a shape whose accessible name is its word; a site with no rating has no shape. */
function statusShape(checks: readonly Check[]): SafeHtml | null {
  const status = siteStatus(checks);
  return status.state === null ? null : renderStateShape(status.state, STATE_WORD[status.state]);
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
  const change = renderChange(none ?? figure.value, {
    estimate: estimate || t.previousEstimate,
    partial: figure.partial,
  });
  // R168: the row's trend has its own unit, read from the stored rows of that unit.
  const unit = trendUnit(range);
  const trendRows =
    keyLength(range.resolution) === keyLength(unit === "hour" ? "hour" : "day")
      ? t.rows
      : store.hourlySeries(site, range.start, range.end, keyLength("day"));
  const trendResolution = unit === "hour" ? "hour" : "day";
  const trendSpan = { ...range, resolution: trendResolution } as const;
  const trendPoints = buildPoints(
    range,
    trendResolution,
    new Map(trendRows.map((r) => [r.key, r.visits])),
    new Set(),
    new Map(trendRows.map((r) => [r.key, r.hours])),
    t.dueHour,
  );
  // The unfinished bucket is left out, and so is a first day that is not a whole UTC day of the range.
  const trend = renderRowTrend({
    title: `${plain("visits")} per ${unit} for ${site}`,
    unit,
    points: trendPoints.slice(
      unit === "hour" || range.start.getTime() % DAY_MS === 0 ? 0 : 1,
      finishedCount(trendPoints, trendSpan, t.overLimit),
    ),
  });
  const visitsFigure = figureOf("visits", t.current?.visits ?? null, estimate, t.currentPartial);
  const markup = html`<li><a class="site-row" href="${tabHref(sitePath(site), { ...query, page: undefined }, DEFAULT_TAB)}">
<span class="c-name">${statusShape(checks)}<span class="trunc">${site}</span></span>
<span class="c-series">${trend}</span>
<span class="c-visits">${labelled(plain("visits"), html`<span class="num">${visitsFigure.number}</span>${marksOf(visitsFigure.marks)}`)}</span>
<span class="c-change">${labelled(plain("change"), change)}</span>
</a></li>
`;
  const count = (check: Check) => shareWords(check, figures);
  return {
    site,
    estimate: estimate || t.previousEstimate,
    checks,
    count,
    markup,
    visits: t.current?.visits ?? 0,
    totals: { t, estimate },
  };
}

/**
 * R96: one line: the dates of the range and, when there is one, of the one before it, and nothing
 * else ("24 Oct to 22 Nov 2026 · against 24 Sep to 23 Oct 2026"). Hourly ranges give the hour
 * too. Each date is one `time` element that does not break across lines.
 */
export function rangeDates(range: ResolvedRange): SafeHtml {
  const hourly = range.resolution === "hour";
  const span = (r: { start: Date; end: Date }) => {
    // Hours are given when the range does not begin and end at midnight.
    const whole = r.start.getTime() % DAY_MS === 0 && r.end.getTime() % DAY_MS === 0;
    return hourly && !whole
      ? momentSpan(hourIso(r.start), hourIso(new Date(r.end.getTime() - HOUR_MS)))
      : daySpan(dayOf(r.start), dayOf(new Date(r.end.getTime() - 1)));
  };
  if (range.previous === null) return span(range);
  // The earlier range leaves its year out when it lies wholly in the year the range ends in ("· against 27 Sep to 26 Oct").
  const last = (r: { end: Date }) => dayOf(new Date(r.end.getTime() - 1));
  const before =
    !(hourly && range.previous.start.getTime() % DAY_MS !== 0) &&
    dayOf(range.previous.start).slice(0, 4) === last(range).slice(0, 4) &&
    last(range.previous).slice(0, 4) === last(range).slice(0, 4) &&
    dayOf(range.previous.start) !== last(range.previous)
      ? html`${timeDayShort(dayOf(range.previous.start))} to ${timeDayShort(last(range.previous))}`
      : span(range.previous);
  return html`${span(range)}<span class="against"> · against ${before}</span>`;
}

/** R156: the fewest page views, in either range, for a path to be listed among the largest changes. */
const MIN_VIEWS = 50;
const NO_PRECEDING_LINE = "There is no preceding range to compare page views with.";
const NO_PATH_DATA_LINE = "There is no path data to compare for this range and the one before it.";
const NO_BIG_CHANGE_LINE = "No page reached 50 page views in either range.";
const NO_CHANGE_LINE = "No path's page views changed between the two ranges.";

interface Changed {
  readonly site: string;
  readonly path: string;
  readonly now: number;
  readonly before: number;
  readonly comparison: SiteComparison;
}

/** R168: the trend of a listed path, from its stored days of the list the change rests on; an hourly range draws its one day. */
function pathTrend(
  store: ReportingStore,
  e: Changed,
  range: ResolvedRange,
  window: { readonly from: string; readonly to: string },
): SafeHtml {
  const unit: TrendUnit = trendUnit(range) === "hour" ? "day" : trendUnit(range);
  const days = new Map(
    store
      .valueDays(e.site, e.comparison.source, e.path, window.from, window.to)
      .map((d) => [d.day, d.n]),
  );
  const points: Point[] = [];
  for (
    let at = Date.parse(`${window.from}T00:00:00Z`);
    at < Date.parse(`${window.to}T00:00:00Z`);
    at += DAY_MS
  ) {
    const key = dayOf(new Date(at));
    points.push({
      key,
      label: key,
      value: days.get(key) ?? null,
      estimate: false,
      partial: false,
      pending: false,
    });
  }
  return renderRowTrend({ title: `${plain("pageViews")} per ${unit} for ${e.path}`, unit, points });
}

/**
 * R156, R72: the five paths, over all sites, whose page views changed most against the preceding
 * range, each one link to its site narrowed to the path with the range kept; or one line saying why
 * there are none. A site with no path data is left out without a note.
 */
function renderPathChanges(
  store: ReportingStore,
  sites: readonly string[],
  range: ResolvedRange,
  now: Date,
  query: OkQuery,
): { readonly markup: SafeHtml; readonly estimate: boolean } {
  const heading = html`<div class="card-head"><h2>${plain("largestChanges")}</h2><p>Page views, against the period before</p></div>
`;
  const line = (text: string) => ({
    markup: html`<section id="path-changes" class="card">
${heading}<p>${text}</p>
</section>
`,
    estimate: false,
  });
  if (range.previous === null) return line(NO_PRECEDING_LINE);
  const window = dayWindow(range, now);
  const found: Changed[] = [];
  for (const site of sites) {
    const comparison = compareSite(store, site, range, PAGES_SPEC, window);
    if (typeof comparison === "string") continue;
    for (const c of candidates(store, site, comparison, PAGES_SPEC.limit)) {
      found.push({ ...c, site, comparison });
    }
  }
  if (found.length === 0) return line(NO_PATH_DATA_LINE);
  // R156: a path needs MIN_VIEWS page views in the range or in the one before to be listed.
  const shown = largestChanges(
    found.filter((e) => e.now >= MIN_VIEWS || e.before >= MIN_VIEWS),
    SHOWN_CHANGES,
  );
  if (shown.length === 0) {
    return line(found.some((e) => e.now !== e.before) ? NO_BIG_CHANGE_LINE : NO_CHANGE_LINE);
  }
  const rows = shown.map((e) => {
    const views = formatValue(e.now, e.comparison.sampledNow, partialOf(e.comparison));
    const inner = html`<span class="c-path"><span class="trunc">${e.path}</span>
<span class="c-site"><span class="visually-hidden">${plain("site")}: </span>${e.site}</span></span>
<span class="c-series">${pathTrend(store, e, range, window)}</span>
<span class="c-views"><span class="visually-hidden">${plain("pageViews")}: </span>${views}</span>
<span class="c-change"><span class="visually-hidden">${plain("change")}: </span>${markedChange(e.comparison, e.now, e.before)}</span>
`;
    // A stored value no address can carry is shown as text, not linked (R52).
    return isPagePath(e.path)
      ? html`<li><a class="change-row" href="${tabHref(sitePath(e.site), query, DEFAULT_TAB, DEFAULT_MEASURE, query, e.path)}">
${inner}</a></li>
`
      : html`<li><div class="change-row">
${inner}</div></li>
`;
  });
  return {
    estimate: shown.some((e) => estimateOf(e.comparison)),
    markup: html`<section id="path-changes" class="card">
${heading}<ul class="changes">
${rows}</ul>
</section>
`,
  };
}

/** R154: visits or page views summed over all sites, with the change of the sums and the preceding sum. */
function renderTotals(
  rows: readonly SiteRow[],
  range: ResolvedRange,
): { readonly markup: SafeHtml; readonly estimate: boolean } {
  const none = range.previous === null;
  let estimate = false;
  const cell = (key: "visits" | "pageViews", term: "visits" | "pageViews") => {
    // The figures and the change rest on one set: the sites whose own change is a figure. A site
    // with data that is left out marks them partial.
    const own = (r: SiteRow) =>
      pairedChange(
        r.totals.t.paired,
        key,
        r.totals.t.current !== null,
        r.totals.t.previous !== null,
      );
    const usable = rows.filter((r) => typeof own(r).value === "number");
    // With no change figure at all, the figures add up every site with data, and the change is
    // the one reason they share.
    const shownSet = usable.length === 0 ? rows.filter((r) => r.totals.t.current !== null) : usable;
    const sum = (set: readonly SiteRow[], pick: (r: SiteRow["totals"]) => number | null) =>
      set.length === 0 ? null : set.reduce((a, r) => a + (pick(r.totals) ?? 0), 0);
    const now = sum(shownSet, (r) => r.t.current?.[key] ?? null);
    const marked = shownSet.some((r) => r.totals.estimate);
    const markedBefore = usable.some((r) => r.totals.t.previousEstimate);
    const leftOut = rows.some((r) => !shownSet.includes(r) && r.totals.t.current !== null);
    const partial = leftOut || shownSet.some((r) => r.totals.t.currentPartial);
    const partialBefore = leftOut || usable.some((r) => r.totals.t.previousIncomplete);
    // The change is like for like, as each site's own: the paired sums of the same sites.
    const changePartial =
      partialBefore || usable.some((r) => own(r).partial || r.totals.t.previousIncomplete);
    const paired = (side: "current" | "previous") =>
      usable.reduce((a, r) => a + r.totals.t.paired[side][key], 0);
    const first = rows[0]?.totals.t;
    const firstWord: ChangeValue =
      first === undefined
        ? "no earlier data"
        : pairedChange(first.paired, key, first.current !== null, first.previous !== null).value;
    const value: ChangeValue = none
      ? "no preceding range"
      : usable.length === 0
        ? firstWord
        : changeValue(paired("current"), paired("previous"));
    estimate ||= marked || markedBefore;
    const total = figureOf(key, now, marked, partial);
    return html`<li class="total">
<span class="t-label">${plain(term)}</span>
<span class="t-line"><span class="t-figure"><span class="num">${total.number}</span>${marksOf(total.marks)}</span>
<span class="t-change"><span class="visually-hidden">${plain("change")}: </span>${renderChange(value, { estimate: marked || markedBefore, partial: changePartial })}</span></span>
</li>
`;
  };
  const cells = [cell("visits", "visits"), cell("pageViews", "pageViews")];
  return {
    estimate,
    markup: html`<ul class="totals" aria-label="${plain("allSitesTotal")}">
${cells}</ul>
`,
  };
}

export function renderOverview(
  store: ReportingStore,
  sites: readonly string[],
  query: OkQuery,
  now: Date,
): { readonly main: SafeHtml; readonly header: SafeHtml; readonly script: boolean } {
  const range = resolveRange(
    query,
    now,
    query.range === "all" || query.range === "custom" ? earliestOf(store, sites, true) : null,
  );
  const firstSite = earliestOf(store, sites, false);
  const built = sites.map((site) => siteRow(store, site, range, now, query));
  const rows = [...built].sort((a, b) => b.visits - a.visits || compareBytes(a.site, b.site));
  const zone = zoneSection(store, range, firstSite === null ? null : dayOf(firstSite), now);
  const changes = rows.length === 0 ? null : renderPathChanges(store, sites, range, now, query);
  const totals = rows.length === 0 ? null : renderTotals(rows, range);
  const estimate =
    rows.some((r) => r.estimate) || (changes?.estimate ?? false) || (totals?.estimate ?? false);
  const banners = bannerEntries(built.map((r) => ({ site: r.site, checks: r.checks }))).map(
    (e) => ({
      ...e,
      count: built.find((r) => r.site === e.site)?.count(e.check) ?? null,
    }),
  );
  const trendName = RANGE_LINKS.find((r) => r.range === query.range && query.end === undefined);
  const main = html`<div class="title-row">
<div class="title"><h1>${plain("allSites")}</h1>
<p class="dates">${rangeDates(range)}</p></div>
${totals?.markup ?? null}</div>
${renderBanners(banners, query)}${estimateNote(estimate)}${
  rows.length === 0
    ? null
    : html`<section id="sites" class="card">
<h2 class="visually-hidden">${plain("sites")}</h2>
<ul class="sites">
<li class="site-head" aria-hidden="true"><span class="c-name">${plain("site")}</span><span class="c-series">${trendName?.label ?? "Trend"}</span><span class="c-visits">${plain("visits")}</span><span class="c-change">${plain("change")}</span></li>
${rows.map((r) => r.markup)}</ul>
</section>
`
}${changes?.markup ?? null}${zone}`;
  // R152: the mark, the page's name and the range: presets between the steps, one button below 700 px.
  const header = html`<header class="overview-header">
${brand()}
<span class="where">${plain("allSites")}</span>
${renderRangeNav("/", query, DEFAULT_TAB, now, earliestOf(store, sites, true), range, "overview")}
${themeButton(tabHref("/", query, DEFAULT_TAB))}</header>`;
  return { main, header, script: true };
}

/** The figure of a total or a bucket and its marks apart, so a tile can set the marks smaller. */
function figureOf(
  key: MeasureKey,
  value: number | null,
  estimate: boolean,
  partial: boolean,
): { readonly number: string; readonly marks: string } {
  if (value === null) return { number: NO_DATA, marks: "" };
  const text = key === "bytes" ? formatBytes(value) : formatNumber(value);
  const marks = estimate ? (partial ? "estimate, partial" : "estimate") : partial ? "partial" : "";
  return { number: estimate ? `~${text}` : text, marks: marks === "" ? "" : `(${marks})` };
}

type Tile = (typeof TILES)[number];

/** R84: the bucket with the largest figure, as text; ties go to the earliest bucket. */
/** R84, R104: the peak names the unfinished bucket "so far" when it is the peak. */
function peakLine(points: readonly Point[], tile: Tile, open: number): SafeHtml {
  let peak: Point | null = null;
  let at = -1;
  for (let i = 0; i < points.length; i++) {
    const p = points[i];
    if (p === undefined || p.pending || p.value === null) continue;
    if (peak === null || p.value > (peak.value ?? 0)) {
      peak = p;
      at = i;
    }
  }
  if (peak === null) return html`No data in this range`;
  const f = figureOf(tile.key, peak.value, peak.estimate, peak.partial);
  const noun = tile.noun === "" ? "" : ` ${tile.noun}`;
  const text = `${f.number}${noun}${f.marks === "" ? "" : ` ${f.marks}`}`;
  return html`Peak: ${timeAs(peak.key, peak.label)}, ${at >= open ? soFarText(text) : text}`;
}

interface TileFigures {
  readonly tile: Tile;
  readonly points: readonly Point[];
  readonly previousPoints: readonly Point[];
  readonly estimate: boolean;
  readonly total: number | null;
  readonly earlier: number | null;
  readonly change: {
    readonly text: string;
    readonly value: ChangeValue;
    readonly partial: boolean;
  };
}

function marksOf(marks: string): SafeHtml | null {
  return marks === "" ? null : html`<span class="t-marks"> ${marks}</span>`;
}

/** R65, R72: one tile: label, figure, change, the preceding figure and a small series, as a link. */
function renderTile(
  f: TileFigures,
  t: Totals,
  range: ResolvedRange,
  site: string,
  href: string,
  current: boolean,
): SafeHtml {
  const none = range.previous === null;
  const total = figureOf(f.tile.key, f.total, f.estimate, t.currentPartial);
  const earlier = figureOf(f.tile.key, f.earlier, t.previousEstimate, t.previousIncomplete);
  const change = renderChange(none ? "no preceding range" : f.change.value, {
    estimate: f.estimate || t.previousEstimate,
    partial: f.change.partial,
  });
  const count = finishedCount(f.points, range, t.overLimit);
  const spark = renderSparkline({
    title: `${f.tile.label} per ${NOUN[range.resolution]} for ${site}`,
    current: f.points.slice(0, count),
    previous: f.previousPoints.slice(0, count),
  });
  return html`<li><a class="tile" href="${href}"${current ? html` aria-current="true"` : null}>
<span class="t-label">${f.tile.label}</span>
<span class="t-figure"><span class="t-num">${total.number}</span>${marksOf(total.marks)}</span>
<span class="t-change"><span class="visually-hidden">${plain("change")}: </span>${change}</span>
${!none && f.earlier !== null ? html`<span class="t-prev">vs <span class="t-num">${earlier.number}</span>${marksOf(earlier.marks)}</span>\n` : null}<span class="t-series">${spark}</span>
</a></li>
`;
}

/**
 * R65, R66, R84: the Traffic tab: four tiles, each a link that sets the measure, and one card with
 * the chosen measure as a line over the range before, its readout line, legend and figures.
 */
export function renderTrafficTab(
  store: ReportingStore,
  site: string,
  range: ResolvedRange,
  now: Date,
  query: OkQuery,
): { readonly markup: SafeHtml; readonly estimate: boolean } {
  const t = readTotals(store, site, range, now);
  const previousRows: readonly SeriesRow[] =
    range.previous === null
      ? []
      : store.hourlySeries(
          site,
          range.previous.start,
          range.previous.end,
          keyLength(range.resolution),
        );
  const hours = new Map(t.rows.map((r) => [r.key, r.hours]));
  const previousEstimateDays =
    range.previous === null
      ? new Set<string>()
      : new Set(store.estimateDays(site, range.previous.start, range.previous.end));
  let estimate = t.previousEstimate;
  const figures = TILES.map((tile): TileFigures => {
    const values = new Map(t.rows.map((r) => [r.key, r[tile.key]]));
    const points = buildPoints(range, range.resolution, values, t.estimateDays, hours, t.dueHour);
    const previousPoints =
      range.previous === null
        ? []
        : buildPoints(
            range.previous,
            range.resolution,
            new Map(previousRows.map((r) => [r.key, r[tile.key]])),
            previousEstimateDays,
          );
    const total = t.current === null ? null : t.current[tile.key];
    const earlier = t.previous === null ? null : t.previous[tile.key];
    const isEstimate = total !== null && points.some((p) => p.estimate && p.value !== null);
    estimate ||= isEstimate;
    return {
      tile,
      points,
      previousPoints,
      estimate: isEstimate,
      total,
      earlier,
      change: pairedChange(t.paired, tile.key, total !== null, earlier !== null),
    };
  });
  const path = sitePath(site);
  const chosen = figures.find((f) => f.tile.name === query.measure) ?? figures[0];
  if (chosen === undefined) throw new Error("no tile");
  const noun = NOUN[range.resolution];
  const title = `${chosen.tile.label} per ${noun}`;
  const previous = range.previous === null ? null : chosen.previousPoints;
  // The unfinished last bucket is kept apart from a stored partial mark: the chart names it "so far".
  const open = finishedCount(chosen.points, range, t.overLimit);
  const shown = chosen.points;
  const bytes = chosen.tile.key === "bytes";
  const text = bytes ? formatBytes : formatNumber;
  const format = (p: Point) => formatPointWith(p, text);
  const tiles = figures.map((f) =>
    renderTile(
      f,
      t,
      range,
      site,
      tabHref(path, query, query.tab, f.tile.name),
      f.tile.name === query.measure,
    ),
  );
  const markup = html`<section id="traffic">
<ul class="tiles">
${tiles}</ul>
${renderChartCard({
  heading: html`<h2>${title}</h2>
`,
  readout: peakLine(shown, chosen.tile, open),
  chart: renderLineChart({
    title: `${title} for ${site}`,
    description: `Line chart of ${chosen.tile.label.toLowerCase()}, one point per ${noun}${previous === null ? "" : ", over the period before as a dashed line"}. The same figures follow as a table.`,
    current: shown,
    previous,
    format,
    axis: text,
    open,
  }),
  legend: html`${renderLegend(lineItems(shown, previous, open))}
`,
  table: renderComparisonTable({
    caption: `${title} for ${site}`,
    period: PERIOD[range.resolution],
    measure: chosen.tile.label,
    current: shown,
    previous,
    format,
    open,
  }),
  explain: { terms: [chosen.tile.term, "thisPeriod", "periodBefore", "change", "utc"] },
})}
</section>`;
  return { markup, estimate };
}
