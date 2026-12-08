// The Traffic views: the overview and a site's Traffic section (R29 to R31, R39 to R41, R43).

import { hourIso } from "../collection/store";
import { DAY_MS, floorHour, HOUR_MS } from "../collection/window";
import { dayWindow, PAGES_SPEC } from "./breakdowns";
import { card, rowFigure } from "./card";
import { renderChange } from "./change-mark";
import {
  NO_RANGE_DATA,
  peakOf,
  type ReadingWords,
  readingLines,
  renderChart,
  renderChartCard,
  renderComparisonTable,
  renderLegend,
  renderMeasureChart,
  renderTable,
  stateItems,
} from "./chart";
import { readFigures } from "./check-figures";
import {
  bannerEntries,
  type Check,
  type RangeFigures,
  rateChecks,
  STATE_WORD,
  siteStatus,
} from "./checks";
import { type CsvBlock, round } from "./csv";
import { daySpan, momentSpan, timeAs, timeDayShort } from "./dates";
import { dueEnd } from "./due";
import { html, type SafeHtml } from "./escape";
import { shareWords } from "./health";
import { type HoursNotCollected, hoursNotCollected } from "./incomplete-hours";
import { brand, themeButton } from "./layout";
import { chartResolution, notFoundFigures, offersHour, speedFigures } from "./measures";
import { earlierName, renderSentence } from "./overview-sentence";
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
  type Span,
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
  DEFAULT_GRAIN,
  DEFAULT_MEASURE,
  DEFAULT_TAB,
  type GrainName,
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
  type HourFigures,
  INCOMPLETE_CLASS,
  INCOMPLETE_ICON_ONLY,
  INCOMPLETE_MARK,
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
import { hourLabel, readTodaySoFar, type TodaySoFar } from "./today-so-far";

type OkQuery = Extract<Query, { ok: true }>;

export const ESTIMATE_NOTE = "Estimates are marked ~ and (estimate).";

/** R157: the four measures, in order. `name` is the measure in the address. */
interface Measure {
  readonly name: MeasureName;
  readonly label: string;
  /** The figure a count reads; the other measures are read from stored days. */
  readonly key?: MeasureKey;
  /** What one unit is called in the reading line; a figure that carries its own unit has none. */
  readonly noun: string;
  /** R157: for loading speed and the not-found share, a fall is the better change. */
  readonly fallIsBetter: boolean;
  /** One figure as text. */
  readonly text: (value: number) => string;
  /** R232: a value on the axis, exact: a top of 2.5 s halves to 1.25 s, never a rounded 1.3 s. */
  readonly axis: (value: number) => string;
}

/** An axis value as it is, without float noise or a trailing zero: 0.0025, never a rounded 0. */
export const exact = (value: number) => String(Number(value.toPrecision(12)));

const MEASURE_LIST: readonly Measure[] = [
  {
    name: "visits",
    label: plain("visits"),
    key: "visits",
    noun: "visits",
    fallIsBetter: false,
    text: formatNumber,
    axis: formatNumber,
  },
  {
    name: "views",
    label: plain("pageViews"),
    key: "pageViews",
    noun: "page views",
    fallIsBetter: false,
    text: formatNumber,
    axis: formatNumber,
  },
  {
    name: "speed",
    label: plain("speed"),
    noun: "",
    fallIsBetter: true,
    text: (v) => `${v.toFixed(1)} s`,
    axis: (v) => `${exact(v)} s`,
  },
  {
    name: "notfound",
    label: "Pages not found",
    noun: "",
    fallIsBetter: true,
    text: (v) => `${v.toFixed(1)}%`,
    axis: (v) => `${exact(v)}%`,
  },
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
  if (query.grain !== DEFAULT_GRAIN) params.push(`grain=${query.grain}`);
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
  grain: GrainName = query.grain,
): string {
  const params = rangeParams(range);
  if (tab !== DEFAULT_TAB) params.push(`tab=${tab}`);
  if (measure !== DEFAULT_MEASURE) params.push(`measure=${measure}`);
  if (grain !== DEFAULT_GRAIN) params.push(`grain=${grain}`);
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
    ...(query.grain === DEFAULT_GRAIN ? [] : [`grain=${query.grain}`]),
    // R165: the order of the Pages list survives a change of site.
    ...(tab === "pages" && query.page === undefined && query.order === "changed"
      ? ["order=changed"]
      : []),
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

/** R259: the note when no hour is counted (the incomplete figure rests on days or lists, not hours). */
export const INCOMPLETE_NOTE = "Incomplete: some data in this range was not collected.";

/** R259: "Incomplete: 5 of 720 hours in this range were not collected." */
export function incompleteSentence(count: HoursNotCollected): string {
  if (count.missing === 0) return INCOMPLETE_NOTE;
  const [n, of] = [formatNumber(count.missing), formatNumber(count.of)];
  return `Incomplete: ${n} of ${of} hours in this range ${count.missing === 1 ? "was" : "were"} not collected.`;
}

/**
 * One line for a page where some figure carries the incomplete mark: the icon and what it means;
 * the footer already links the collection status. `markup` is what the page shows besides this note.
 */
export function incompleteNote(markup: SafeHtml, count: HoursNotCollected): SafeHtml | null {
  if (!markup.toString().includes(`class="${INCOMPLETE_CLASS}"`)) return null;
  return html`<p class="incomplete-note">${INCOMPLETE_ICON_ONLY} ${incompleteSentence(count)} <a href="/status">Collection status →</a></p>
`;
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
    figurePartial: t.currentPartial,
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
  const markup = html`<li><a class="site-row" href="${tabHref(sitePath(site), { ...query, page: undefined }, DEFAULT_TAB)}">
<span class="c-name">${statusShape(checks)}<span class="trunc">${site}</span></span>
<span class="c-series">${trend}</span>
${rowFigure({ cls: "c-visits", label: plain("visits"), value: t.current?.visits ?? null, estimate, partial: t.currentPartial })}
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
  const changesCard = (body: SafeHtml, endsWithRows: boolean) =>
    card({
      id: "path-changes",
      title: plain("largestChanges"),
      unit: "page views",
      aside: "against the period before",
      body,
      endsWithRows,
    });
  const line = (text: string) => ({
    markup: changesCard(
      html`<p class="note">${text}</p>
`,
      false,
    ),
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
    const views = rowFigure({
      cls: "c-views",
      label: plain("pageViews"),
      value: e.now,
      estimate: e.comparison.sampledNow,
      partial: partialOf(e.comparison),
    });
    const inner = html`<span class="c-path"><span class="trunc">${e.path}</span>
<span class="c-site"><span class="visually-hidden">${plain("site")}: </span>${e.site}</span></span>
<span class="c-series">${pathTrend(store, e, range, window)}</span>
${views}
<span class="c-change"><span class="visually-hidden">${plain("change")}: </span>${markedChange(e.comparison, e.now, e.before, partialOf(e.comparison))}</span>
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
    markup: changesCard(
      html`<ul class="changes">
${rows}</ul>
`,
      true,
    ),
  };
}

/** R154: visits or page views summed over all sites, with the change of the sums and the preceding sum. */
function renderTotals(
  rows: readonly SiteRow[],
  range: ResolvedRange,
): {
  readonly markup: SafeHtml;
  readonly estimate: boolean;
  /** R264: the visits sum and its change, which the opening sentence states. */
  readonly visits: { readonly now: number | null; readonly change: ChangeValue };
} {
  const none = range.previous === null;
  let estimate = false;
  let visitsFigure: { now: number | null; change: ChangeValue } = { now: null, change: "" };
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
    if (key === "visits") visitsFigure = { now, change: value };
    // R265: the preceding range's figure of the same sites, under the total.
    const before =
      none || usable.length === 0 ? null : sum(usable, (r) => r.t.previous?.[key] ?? null);
    const total = figureOf(key, now, marked, partial);
    return html`<li class="card total">
<span class="t-label">${plain(term)}</span>
<span class="t-line"><span class="t-figure"><span class="num">${total.number}</span>${marksOf(total.marks)}</span>
<span class="t-change"><span class="visually-hidden">${plain("change")}: </span>${renderChange(value, { estimate: marked || markedBefore, partial: changePartial, figurePartial: partial })}</span></span>
${
  before === null
    ? null
    : html`<span class="t-prev">vs ${formatNumber(before)}</span>
`
}</li>
`;
  };
  const cells = [cell("visits", "visits"), cell("pageViews", "pageViews")];
  return {
    estimate,
    visits: visitsFigure,
    markup: html`<ul class="totals" aria-label="${plain("allSitesTotal")}">
${cells}</ul>
`,
  };
}

/** R266: the card of today's visits so far, against the usual figure when there is one. */
function renderToday(figures: TodaySoFar | null, now: Date): SafeHtml {
  const body =
    figures === null
      ? html`<p class="today-note">No hour of today has ended yet.</p>
`
      : html`<p class="today-line"><span class="t-figure">${formatNumber(figures.visits)} ${figures.visits === 1 ? "visit" : "visits"}</span> ${
          figures.change === null
            ? null
            : html`<span class="t-change">${renderChange(figures.change)}</span> `
        }${
          figures.usual === null
            ? null
            : html`<span class="t-prev">usually ${formatNumber(figures.usual)} by <time datetime="${`${now.toISOString().slice(0, 10)}T${String(figures.hour).padStart(2, "0")}:00Z`}">${hourLabel(figures.hour)}</time></span>`
        }</p>
`;
  // The frame shows the label as plain muted text, not as a card head, so this is not a titled card (R243, R256).
  return html`<div id="today" class="card today" role="group" aria-labelledby="today-label"><p id="today-label" class="t-label">Today so far</p>
${body}</div>
`;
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
  // R264: the sentence names the worst site first and counts the others.
  const needing = bannerEntries(built.map((r) => ({ site: r.site, checks: r.checks }))).map(
    (e) => ({
      ...e,
      count: built.find((r) => r.site === e.site)?.count(e.check) ?? null,
      href: tabHref(sitePath(e.site), query, "health"),
    }),
  );
  const sentence = renderSentence({
    sites: rows.length,
    visits: totals?.visits.now ?? null,
    change: totals?.visits.change ?? "no earlier data",
    earlier: earlierName(
      Math.round((range.end.getTime() - range.start.getTime()) / DAY_MS),
      query.range,
    ),
    needing,
  });
  const today = rows.length === 0 ? null : renderToday(readTodaySoFar(store, sites, now), now);
  const incomplete = incompleteNote(
    html`${totals?.markup ?? null}${rows.map((r) => r.markup)}${changes?.markup ?? null}`,
    hoursNotCollected(store, sites, range, now),
  );
  const trendName = RANGE_LINKS.find((r) => r.range === query.range && query.end === undefined);
  const main = html`<div class="title-row">
<div class="title"><h1>${plain("allSites")}</h1>
<p class="dates">${rangeDates(range)}</p>
${
  sentence === null
    ? null
    : html`<p class="sentence">${sentence}</p>
`
}</div>
${totals?.markup ?? null}</div>
${today}${estimateNote(estimate)}${incomplete}${
  rows.length === 0
    ? null
    : card({
        id: "sites",
        title: plain("sites"),
        endsWithRows: true,
        body: html`<ul class="sites">
<li class="site-head col-head" aria-hidden="true"><span class="c-name">${plain("site")}</span><span class="c-series">${trendName?.label ?? "Trend"}</span><span class="c-visits">${plain("visits")}</span><span class="c-change">${plain("change")}</span></li>
${rows.map((r) => r.markup)}</ul>
`,
      })
}${changes?.markup ?? null}${zone}`;
  // R152: the mark, the page's name and the range: presets between the steps, one button below 700 px.
  const header = html`<header class="overview-header">
${brand()}
<span class="where">${plain("allSites")}</span>
${renderRangeNav("/", query, DEFAULT_TAB, now, earliestOf(store, sites, true), range, "overview")}
${themeButton(tabHref("/", query, DEFAULT_TAB))}</header>`;
  return { main, header, script: true };
}

/** The marks of a figure: an estimate is said in words, an incomplete figure has the icon. */
interface Marks {
  readonly estimate: boolean;
  readonly partial: boolean;
}

const NO_MARKS: Marks = { estimate: false, partial: false };

/** The figure of a total or a bucket and its marks apart, so a tile can set the marks smaller. */
function figureOf(
  key: MeasureKey,
  value: number | null,
  estimate: boolean,
  partial: boolean,
): { readonly number: string; readonly marks: Marks } {
  if (value === null) return { number: NO_DATA, marks: NO_MARKS };
  const text = key === "bytes" ? formatBytes(value) : formatNumber(value);
  return { number: estimate ? `~${text}` : text, marks: { estimate, partial } };
}

function marksOf(marks: Marks): SafeHtml | null {
  return html`${marks.estimate ? html`<span class="t-marks"> (${plain("estimate")})</span>` : null}${marks.partial ? INCOMPLETE_MARK : null}`;
}

/** What one measure draws and shows over the range and the one before it. */
interface MeasureFigures {
  readonly measure: Measure;
  readonly points: readonly Point[];
  readonly previousPoints: readonly Point[];
  readonly estimate: boolean;
  readonly partial: boolean;
  readonly earlierEstimate: boolean;
  readonly earlierPartial: boolean;
  readonly total: number | null;
  readonly earlier: number | null;
  readonly change: { readonly value: ChangeValue; readonly partial: boolean };
}

/** One figure of a measure as the number and its marks: a count carries its estimate and partial marks. */
function shownFigure(
  m: Measure,
  value: number | null,
  estimate: boolean,
  partial: boolean,
): { readonly number: string; readonly marks: Marks } {
  if (m.key !== undefined) return figureOf(m.key, value, estimate, partial);
  return { number: value === null ? NO_DATA : m.text(value), marks: NO_MARKS };
}

const SWATCH_NOW = html`<svg class="r-sw" width="16" height="4" viewBox="0 0 16 4" aria-hidden="true" focusable="false"><path class="sw-now" d="M0 2h16"/></svg>`;
const SWATCH_THEN = html`<svg class="r-sw" width="16" height="4" viewBox="0 0 16 4" aria-hidden="true" focusable="false"><path class="sw-then" d="M0 2h16"/></svg>`;

/**
 * R160: the reading line as served: the peak, as the bucket's name, its figure with the noun and the
 * figure of the same bucket before. The script writes the bucket under the pointer into the three
 * parts and puts the peak back. Only the bucket not over yet is told "so far".
 */
export function peakReading(
  points: readonly Point[],
  previous: readonly Point[] | null,
  words: ReadingWords,
  text: (value: number) => string,
  open: number,
): SafeHtml {
  let at = -1;
  for (const [i, p] of points.entries()) {
    if (p.pending || p.value === null) continue;
    if (at < 0 || p.value > (points[at]?.value ?? 0)) at = i;
  }
  const peak = points[at];
  if (peak === undefined) return html`<span class="r-day">${NO_RANGE_DATA}</span>`;
  const lines = readingLines(
    peak,
    previous === null ? undefined : previous[at],
    previous !== null,
    (p) => formatPointWith(p, text),
    words,
    at === open,
  );
  return html`<span class="r-day"><span class="r-tag visually-hidden">Peak: </span><span class="r-name">${timeAs(peak.key, peak.label)}</span></span><span class="r-cur">${SWATCH_NOW}<span class="r-val">${lines.now}</span></span><span class="r-prev">${SWATCH_THEN}<span class="r-val">${lines.before}</span></span>`;
}

/** R159: per day / per hour as two links that keep the other parameters; it is shown only where hours are offered. */
function renderGrains(path: string, query: OkQuery, measure: MeasureName): SafeHtml {
  const link = (grain: GrainName, label: string) =>
    html`<a href="${tabHref(path, query, query.tab, measure, query, query.page, grain)}"${query.grain === grain ? html` aria-current="true"` : null}>${label}</a>
`;
  return html`<div class="grains" role="group" aria-label="Buckets">
${link("day", "Per day")}${link("hour", "Per hour")}</div>`;
}

/** R157: one measure of the row: its name, figure, change and the figure it is compared with, as a link. */
function renderMeasure(f: MeasureFigures, href: string, current: boolean, none: boolean): SafeHtml {
  const total = shownFigure(f.measure, f.total, f.estimate, f.partial);
  const earlier = shownFigure(f.measure, f.earlier, f.earlierEstimate, f.earlierPartial);
  const change = renderChange(none ? "no preceding range" : f.change.value, {
    estimate: f.estimate || f.earlierEstimate,
    partial: f.change.partial,
    figurePartial: f.partial,
    fallIsBetter: f.measure.fallIsBetter,
  });
  return html`<li><a class="measure" href="${href}"${current ? html` aria-current="true"` : null}>
<span class="m-label">${f.measure.label}</span>
<span class="m-line"><span class="m-figure"><span class="m-value">${total.number}</span>${marksOf(total.marks)}</span><span class="m-change"><span class="visually-hidden">${plain("change")}: </span>${change}</span></span>
${!none && f.earlier !== null ? html`<span class="m-vs">vs <span class="m-num">${earlier.number}</span>${marksOf(earlier.marks)}</span>\n` : null}</a></li>
`;
}

/** What the Traffic chart and its four measures rest on: read once, drawn by the page and written by the CSV. */
export interface TrafficChart {
  readonly figures: readonly MeasureFigures[];
  readonly chosen: MeasureFigures;
  readonly resolution: Resolution;
  /** The index of the bucket that is not over yet; the length when every bucket is. */
  readonly open: number;
  readonly totals: Totals;
  readonly estimate: boolean;
}

export function readTrafficChart(
  store: ReportingStore,
  site: string,
  range: ResolvedRange,
  now: Date,
  query: OkQuery,
): TrafficChart {
  const t = readTotals(store, site, range, now);
  const chosenMeasure = MEASURE_LIST.find((m) => m.name === query.measure) ?? MEASURE_LIST[0];
  if (chosenMeasure === undefined) throw new Error("no measure");
  const resolution = chartResolution(range, chosenMeasure.name, query.grain);
  const dayResolution = resolution === "hour" ? "day" : resolution;
  const countRows = (span: Span) =>
    store.hourlySeries(site, span.start, span.end, keyLength(resolution));
  const rows = resolution === range.resolution ? t.rows : countRows(range);
  const previousRows: readonly SeriesRow[] =
    range.previous === null ? [] : countRows(range.previous);
  const hours = new Map(rows.map((r) => [r.key, r.hours]));
  const previousEstimateDays =
    range.previous === null
      ? new Set<string>()
      : new Set(store.estimateDays(site, range.previous.start, range.previous.end));
  const speed = speedFigures(store, site, range, dayResolution, now);
  const missing = notFoundFigures(store, site, range, dayResolution, now);
  let estimate = t.previousEstimate;
  const figures = MEASURE_LIST.map((measure): MeasureFigures => {
    const key = measure.key;
    if (key === undefined) {
      const read = measure.name === "speed" ? speed : missing;
      return {
        measure,
        points: read.points,
        previousPoints: read.previousPoints,
        estimate: false,
        partial: false,
        earlierEstimate: false,
        earlierPartial: false,
        total: read.total,
        earlier: read.earlier,
        change: {
          value: read.total === null ? NO_DATA : changeValue(read.total, read.earlier),
          partial: false,
        },
      };
    }
    // Only a count the chart draws is bucketed; the other count is read for its figure alone.
    const drawn = measure.name === chosenMeasure.name;
    const points = drawn
      ? buildPoints(
          range,
          resolution,
          new Map(rows.map((r) => [r.key, r[key]])),
          t.estimateDays,
          hours,
          t.dueHour,
        )
      : [];
    const previousPoints =
      range.previous === null || !drawn
        ? []
        : buildPoints(
            range.previous,
            resolution,
            new Map(previousRows.map((r) => [r.key, r[key]])),
            previousEstimateDays,
          );
    const total = t.current === null ? null : t.current[key];
    const earlier = t.previous === null ? null : t.previous[key];
    const isEstimate = total !== null && t.estimateDays.size > 0;
    estimate ||= isEstimate;
    return {
      measure,
      points,
      previousPoints,
      estimate: isEstimate,
      partial: t.currentPartial,
      earlierEstimate: t.previousEstimate,
      earlierPartial: t.previousIncomplete,
      total,
      earlier,
      change: pairedChange(t.paired, key, total !== null, earlier !== null),
    };
  });
  const chosen = figures.find((f) => f.measure.name === chosenMeasure.name);
  if (chosen === undefined) throw new Error("no measure");
  // The unfinished last bucket is kept apart from a stored partial mark: the chart names it "so far".
  const open = finishedCount(chosen.points, { ...range, resolution }, t.overLimit);
  return { figures, chosen, resolution, open, totals: t, estimate: estimate || chosen.estimate };
}

/**
 * R157 to R160: the Traffic tab: one card with four measures in a row, each a link that sets the
 * measure; under them the reading line, the per day / per hour control where hours are offered, the
 * chosen measure as a line over the range before, the marks it uses and its figures.
 */
export function renderTrafficTab(
  store: ReportingStore,
  site: string,
  range: ResolvedRange,
  now: Date,
  query: OkQuery,
): { readonly markup: SafeHtml; readonly estimate: boolean } {
  const { figures, chosen, resolution, open, estimate } = readTrafficChart(
    store,
    site,
    range,
    now,
    query,
  );
  const path = sitePath(site);
  const none = range.previous === null;
  const noun = NOUN[resolution];
  const title = `${chosen.measure.label} per ${noun}`;
  const previous = range.previous === null ? null : chosen.previousPoints;
  const text = chosen.measure.text;
  const format = (p: Point) => formatPointWith(p, text);
  const words = { noun: chosen.measure.noun, same: noun };
  const measures = figures.map((f) =>
    renderMeasure(
      f,
      tabHref(path, query, query.tab, f.measure.name),
      f.measure.name === chosen.measure.name,
      none,
    ),
  );
  const markup = html`<section id="traffic">
<div class="card chart-card measure-card${resolution === "hour" ? " per-hour" : ""}">
<h2 class="visually-hidden">${title}</h2>
<ul class="measures">
${measures}</ul>
<div class="measure-body">
<div class="measure-head">
<p class="chart-readout" aria-live="polite">${peakReading(chosen.points, previous, words, text, open)}</p>
${offersHour(range, chosen.measure.name) ? renderGrains(path, query, chosen.measure.name) : null}</div>
${renderMeasureChart({
  title: `${title} for ${site}`,
  description: `Line chart of ${chosen.measure.label.toLowerCase()}, one point per ${noun}${previous === null ? "" : ", over the period before as a dashed line"}. The same figures follow as a table.`,
  current: chosen.points,
  previous,
  format,
  axis: chosen.measure.axis,
  open,
})}
<div class="visually-hidden">
${renderComparisonTable({
  caption: `${title} for ${site}`,
  period: PERIOD[resolution],
  measure: chosen.measure.label,
  current: chosen.points,
  previous,
  format,
  open,
  reading: words,
  fallIsBetter: chosen.measure.fallIsBetter,
})}
</div>
</div>
</div>
</section>`;
  return { markup, estimate };
}

/** The unit a measure is written in, and the decimals of the figures the page computes. */
const CSV_UNITS: Readonly<
  Record<MeasureName, { readonly unit: string; readonly decimals: number }>
> = {
  visits: { unit: "visits", decimals: 0 },
  views: { unit: "page_views", decimals: 0 },
  speed: { unit: "loading_speed_s", decimals: 3 },
  notfound: { unit: "pages_not_found_pct", decimals: 2 },
};

const yes = (flag: boolean) => (flag ? 1 : null);

/**
 * R173: the figures of the Traffic chart as the CSV writes them: the four measures of the row with the
 * figure of the range before, then the buckets of the chosen measure beside those of the range before.
 */
export function trafficBlocks(
  store: ReportingStore,
  site: string,
  range: ResolvedRange,
  now: Date,
  query: OkQuery,
): CsvBlock[] {
  const { figures, chosen, resolution, open } = readTrafficChart(store, site, range, now, query);
  const before = range.previous === null ? [] : chosen.previousPoints;
  const count = Math.max(chosen.points.length, before.length);
  const digits = CSV_UNITS[chosen.measure.name].decimals;
  const at = (list: readonly Point[], i: number) => {
    const p = list[i];
    return p === undefined ? [null, null] : [p.key, p.pending ? null : round(p.value, digits)];
  };
  return [
    {
      title: "Measures",
      header: [
        "measure",
        "unit",
        "value",
        "earlier_value",
        "estimate",
        "partial",
        "earlier_estimate",
        "earlier_partial",
      ],
      rows: figures.map((f) => {
        const u = CSV_UNITS[f.measure.name];
        return [
          f.measure.label,
          u.unit,
          round(f.total, u.decimals),
          round(f.earlier, u.decimals),
          yes(f.estimate),
          yes(f.partial),
          yes(f.earlierEstimate),
          yes(f.earlierPartial),
        ];
      }),
    },
    {
      title: `${chosen.measure.label} per ${NOUN[resolution]}`,
      header: [
        "bucket",
        `${CSV_UNITS[chosen.measure.name].unit}`,
        "estimate",
        "partial",
        "earlier_bucket",
        "earlier_value",
      ],
      rows: Array.from({ length: count }, (_, i) => {
        const p = chosen.points[i];
        return [
          ...at(chosen.points, i),
          p === undefined ? null : yes(p.estimate),
          p === undefined ? null : yes(p.partial || i === open),
          ...at(before, i),
        ];
      }),
    },
  ];
}
