// The Traffic views: the overview and a site's Traffic section (R29 to R31, R39 to R41, R43).

import { hourIso } from "../collection/store";
import { DAY_MS, floorHour, HOUR_MS } from "../collection/window";
import { type BandBar, bandChange, renderBand } from "./band";
import { card, rowFigure } from "./card";
import { renderChange } from "./change-mark";
import {
  peakOf,
  renderChart,
  renderChartCard,
  renderLegend,
  renderTable,
  stateItems,
} from "./chart";
import { readState } from "./check-figures";
import { bannerEntries, type Check, STATE_WORD, siteStatus } from "./checks";
import { type Chrome, type Leads, renderChrome } from "./chrome";
import { comparisonLevel } from "./comparison-line";
import { type CsvBlock, round } from "./csv";
import { daySpan, formatDayShort, formatMonth, momentSpan, timeDayShort } from "./dates";
import { dueEnd } from "./due";
import { html, type SafeHtml } from "./escape";
import { shareWords } from "./health";
import { type HoursNotCollected, hoursNotCollected } from "./incomplete-hours";
import { rangeQuery, sitePath, tabHref } from "./links";
import { chartResolution, isCount, notFoundFigures, speedFigures } from "./measures";
import { renderMovers } from "./movers-card";
import { earlierName, renderSentence } from "./overview-sentence";
import { findPeak } from "./peak";
import { readPeakDetail } from "./peak-read";
import {
  type Resolution,
  type ResolvedRange,
  resolutionForDays,
  resolveRange,
  type Span,
  showsStateDays,
} from "./range";
import {
  compareBytes,
  type ReportingStore,
  type SeriesRow,
  type TrafficFigures,
} from "./read-store";
import { DEFAULT_MEASURE, DEFAULT_TAB, type MeasureName, type Query } from "./rules";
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
  markedHtml,
  NO_DATA,
  NOT_YET,
  type Paired,
  type Point,
  pairedChange,
  pairHours,
} from "./series";
import { formatBytes } from "./speed";
import { renderStateShape } from "./state-mark";
import { periodHead, plain, type TermKey } from "./terms";
import { hourLabel, readTodaySoFar, type TodaySoFar } from "./today-so-far";
import { type Bucket, changeOverUsual, usualOf, usualSpan } from "./usual";

export { rangeQuery, sitePath, tabHref };

type OkQuery = Extract<Query, { ok: true }>;

export const ESTIMATE_NOTE = "Estimates are marked ~ and (estimate).";

/** R157, R270: the measures, in order: the two the page shows as tiles, then the two the CSV file keeps. `name` is the measure in the address. */
interface Measure {
  readonly name: MeasureName;
  readonly label: string;
  /** The figure a count reads; the other measures are read from stored days. */
  readonly key?: MeasureKey;
  /** What one unit is called in the reading line; a figure that carries its own unit has none. */
  readonly noun: string;
  /** For loading speed and the not-found share, a fall is the better change. */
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
export function readTotals(
  store: ReportingStore,
  site: string,
  range: ResolvedRange,
  now: Date,
): Totals {
  // The totals, the preceding figure and the change all cover the hours that are due (R29, R39):
  // the current range and the preceding one, of equal length, are cut at the same point.
  const dueHour = dueEnd(now, "hour");
  const dueLimit = new Date(Math.min(range.end.getTime(), dueHour.getTime()));
  const overLimit = new Date(Math.min(range.drawn.end.getTime(), floorHour(now).getTime()));
  const elapsed = Math.max(0, dueLimit.getTime() - range.start.getTime());
  const elapsedHours = elapsed / HOUR_MS;
  const dueHours = elapsedHours;
  // The unfinished bucket is read and drawn, but no total below counts it (R335).
  const rows = store.hourlySeries(site, range.start, range.drawn.end, keyLength(range.resolution));
  const estimateDays = new Set(store.estimateDays(site, range.start, range.drawn.end));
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
    new Date(Date.parse(`${dayOf(new Date(range.drawn.end.getTime() - 1))}T00:00:00Z`) + DAY_MS),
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

/**
 * R350: hours that were not collected, said with their number and leading to Collection status;
 * they never change a site's state. null when none is missing.
 */
export function missedHoursNote(hours: number): SafeHtml | null {
  if (hours <= 0) return null;
  return html`<a class="missed-note" href="/status">${formatNumber(hours)} ${hours === 1 ? "hour" : "hours"} missing</a>`;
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
  /** R350: the hours of the range that were not collected; a note, never part of the state. */
  readonly missed: number;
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
  // R349: one rating, over the last 30 whole days whatever the range, feeds the status here and the
  // list of entries, so the two cannot disagree (R60).
  const { figures, checks } = readState(store, site, now);
  const missed = hoursNotCollected(store, [site], range, now).missing;
  const visits = new Map(t.rows.map((r) => [r.key, r.visits]));
  const hours = new Map(t.rows.map((r) => [r.key, r.hours]));
  const points = buildPoints(
    range.drawn,
    range.resolution,
    visits,
    t.estimateDays,
    hours,
    t.dueHour,
  );
  const estimate = t.current !== null && points.some((p) => p.estimate && p.value !== null);
  const none = range.previous === null ? "no preceding range" : null;
  const earlier = t.previous === null ? null : t.previous.visits;
  const figure = pairedChange(t.paired, "visits", t.current !== null, earlier !== null);
  const change = renderChange(none ?? figure.value, {
    estimate: estimate || t.previousEstimate,
    partial: figure.partial,
    figurePartial: t.currentPartial,
  });
  const markup = html`<li><a class="site-row" href="${tabHref(sitePath(site), { ...query, page: undefined }, DEFAULT_TAB)}">
<span class="c-name">${statusShape(checks)}<span class="trunc">${site}</span></span>
${rowFigure({ cls: "c-visits", label: plain("visits"), value: t.current?.visits ?? null, estimate, partial: t.currentPartial })}
<span class="c-change">${labelled(plain("change"), change)}</span>
</a>${missedHoursNote(missed)}</li>
`;
  // R351: the share beside a site's name is the latest 30 days' own, so it is left out for other days.
  const count = (check: Check) => (showsStateDays(query) ? shareWords(check, figures) : null);
  return {
    site,
    estimate: estimate || t.previousEstimate,
    checks,
    missed,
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
        ? "no earlier figures"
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

/** R266: the card of today's visits so far, against the usual figure when there is one; none before an hour of today has ended. */
function renderToday(figures: TodaySoFar | null, now: Date): SafeHtml | null {
  if (figures === null) return null;
  const body = html`<p class="today-line"><span class="t-figure">${formatNumber(figures.visits)} ${figures.visits === 1 ? "visit" : "visits"}</span> ${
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

/**
 * R363: the sites the bottom bar leads to from a page without a list of sites (Collection status): the
 * one with the most visits in `range` (ties by name, as Sites orders them) and the one whose worst
 * check is worst, Bad before Warning, in the order of `sites`.
 */
export function leadSites(
  store: ReportingStore,
  sites: readonly string[],
  range: ResolvedRange,
  now: Date,
): Leads {
  const visits = sites.map((site) => ({
    site,
    visits: readTotals(store, site, range, now).current?.visits ?? 0,
  }));
  visits.sort((a, b) => b.visits - a.visits || compareBytes(a.site, b.site));
  const worst = bannerEntries(
    sites.map((site) => ({ site, checks: readState(store, site, now).checks })),
  );
  return { busiest: visits[0]?.site ?? null, worst: worst[0]?.site ?? null };
}

export function renderOverview(
  store: ReportingStore,
  sites: readonly string[],
  query: OkQuery,
  now: Date,
): { readonly main: SafeHtml; readonly chrome: Chrome; readonly script: boolean } {
  const range = resolveRange(
    query,
    now,
    query.range === "all" || query.range === "custom" ? earliestOf(store, sites, true) : null,
  );
  const firstSite = earliestOf(store, sites, false);
  const built = sites.map((site) => siteRow(store, site, range, now, query));
  const rows = [...built].sort((a, b) => b.visits - a.visits || compareBytes(a.site, b.site));
  const zone = zoneSection(store, range, firstSite === null ? null : dayOf(firstSite), now);
  const changes =
    rows.length === 0
      ? null
      : renderMovers(store, sites, range, now, (site, path) =>
          tabHref(sitePath(site), query, DEFAULT_TAB, DEFAULT_MEASURE, query, path),
        );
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
    change: totals?.visits.change ?? "no earlier figures",
    earlier: earlierName(
      Math.round((range.end.getTime() - range.start.getTime()) / DAY_MS),
      query.range,
    ),
    needing,
    window: !showsStateDays(query),
  });
  const today = rows.length === 0 ? null : renderToday(readTodaySoFar(store, sites, now), now);
  const incomplete = incompleteNote(
    html`${totals?.markup ?? null}${rows.map((r) => r.markup)}${changes?.markup ?? null}`,
    hoursNotCollected(store, sites, range, now),
  );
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
<li class="site-head col-head" aria-hidden="true"><span class="c-name">${plain("site")}</span><span class="c-visits">${plain("visits")}</span><span class="c-change">${plain("change")}</span></li>
${rows.map((r) => r.markup)}</ul>
`,
      })
}${changes?.markup ?? null}${zone}`;
  // R363: the bottom bar leads to the busiest site and to the one with the worst check.
  const chrome = renderChrome({
    kind: "sites",
    query,
    range: { path: "/", tab: DEFAULT_TAB, now, earliest: earliestOf(store, sites, true) },
    leads: { busiest: rows[0]?.site ?? null, worst: needing[0]?.site ?? null },
  });
  return { main, chrome, script: true };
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

/** What the Traffic chart and its measures rest on: read once, drawn by the page and written by the CSV; the page shows the two counts. */
export interface TrafficChart {
  readonly figures: readonly MeasureFigures[];
  readonly chosen: MeasureFigures;
  readonly resolution: Resolution;
  /** The index of the bucket that is not over yet; the length when every bucket is. */
  readonly open: number;
  readonly totals: Totals;
  readonly estimate: boolean;
  /** R340: the usual of each bucket of the chosen count (the unfinished one's too); null without one. */
  readonly usuals: readonly (number | null)[];
  /** R340: today's change against the same hours of the 28 days before; null without one. */
  readonly todayChange: number | null;
  /** R341: the level of the dashed line; null without earlier figures. */
  readonly level: number | null;
}

/** R340: the whole buckets of `span` at `resolution`: a bucket not wholly stored has no figure. */
function wholeBuckets(
  store: ReportingStore,
  site: string,
  span: Span,
  resolution: Resolution,
  key: MeasureKey,
): Bucket[] {
  const rows = store.hourlySeries(site, span.start, span.end, keyLength(resolution));
  const points = buildPoints(
    span,
    resolution,
    new Map(rows.map((r) => [r.key, r[key]])),
    new Set(),
    new Map(rows.map((r) => [r.key, r.hours])),
  );
  return points.map((p) => ({
    key: p.key,
    value: p.partial || p.pending ? null : p.value,
  }));
}

/**
 * R340, R341: what the bars are measured against: each whole bucket's usual (the same weekday, hour
 * or month of the span `usualSpan` gives), today's change against the same hours of the 28 days
 * before, and the dashed line's level: the mean bucket of the period before, at All the mean of the
 * buckets shown.
 */
function usualsOf(
  store: ReportingStore,
  site: string,
  range: ResolvedRange,
  now: Date,
  query: OkQuery,
  chosen: MeasureFigures,
  resolution: Resolution,
  open: number,
): Pick<TrafficChart, "usuals" | "todayChange" | "level"> {
  const key = chosen.measure.key;
  if (key === undefined) return { usuals: [], todayChange: null, level: null };
  const span = usualSpan(range);
  const history = span === null ? [] : wholeBuckets(store, site, span, resolution, key);
  const usuals = chosen.points.map((p, i) =>
    i >= open ? null : usualOf(p.key, resolution, history),
  );
  const openPoint = chosen.points[open];
  const today =
    openPoint !== undefined && resolution === "day" && openPoint.key === dayOf(now)
      ? readTodaySoFar(store, [site], now, key === "visits" ? "visits" : "pageViews")
      : null;
  const whole = (list: readonly (Point | Bucket)[]) =>
    list.map((p) => ("partial" in p && (p.partial || p.pending) ? null : p.value));
  const level =
    query.range === "all"
      ? comparisonLevel(whole(chosen.points.slice(0, open)))
      : range.previous === null
        ? null
        : comparisonLevel(whole(wholeBuckets(store, site, range.previous, resolution, key)));
  return { usuals, todayChange: today?.change ?? null, level };
}

/**
 * R340: the unfinished bucket has no bucket of the period before to sit against, so it is read
 * against its usual: the mean of the same weekday, hour or month of that period. With fewer than two
 * such buckets it has no earlier figure.
 */
function withUsual(
  previous: readonly Point[],
  points: readonly Point[],
  resolution: Resolution,
): readonly Point[] {
  const open = points[previous.length];
  if (open === undefined || points.length !== previous.length + 1) return previous;
  const usual = usualOf(open.key, resolution, previous);
  if (usual === null) return previous;
  return [
    ...previous,
    { ...open, value: Math.round(usual), estimate: false, partial: false, pending: false },
  ];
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
  const resolution = chartResolution(range, chosenMeasure.name);
  const dayResolution = resolution === "hour" ? "day" : resolution;
  const countRows = (span: Span) =>
    store.hourlySeries(site, span.start, span.end, keyLength(resolution));
  const rows = resolution === range.resolution ? t.rows : countRows(range.drawn);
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
          range.drawn,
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
        : withUsual(
            buildPoints(
              range.previous,
              resolution,
              new Map(previousRows.map((r) => [r.key, r[key]])),
              previousEstimateDays,
            ),
            points,
            resolution,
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
  const open = finishedCount(chosen.points, { ...range.drawn, resolution }, t.overLimit);
  return {
    figures,
    chosen,
    resolution,
    open,
    totals: t,
    estimate: estimate || chosen.estimate,
    ...usualsOf(store, site, range, now, query, chosen, resolution, open),
  };
}

/** R271: the peak of the chosen count, its bucket and what the stored days say of it; pages and referrers are stored per day, so a month has none to name. */
function readPeak(
  store: ReportingStore,
  site: string,
  range: ResolvedRange,
  now: Date,
  chosen: MeasureFigures,
  resolution: Resolution,
  open: number,
  usuals: readonly (number | null)[],
) {
  const peak = isCount(chosen.measure.name) ? findPeak(chosen.points, open, usuals) : null;
  const peakPoint = peak === null ? undefined : chosen.points[peak.index];
  const detail =
    peak === null || peakPoint === undefined || resolution === "month"
      ? { page: null, referrer: null }
      : readPeakDetail(store, site, range, now, peakPoint.key.slice(0, 10), resolution === "day");
  return { peak, peakPoint, detail };
}

/** The bucket as the label under the bars writes it: "16 Dec", "14:00", "Dec". */
function tickOf(p: Point, resolution: Resolution): string {
  if (resolution === "hour") return p.key.slice(11, 16);
  if (resolution === "month") return formatMonth(p.key).slice(0, 3);
  return formatDayShort(p.key.slice(0, 10));
}

/** What a bar's change is against, as the line under the figure reads it (the frame's words). */
function againstOf(p: Point, resolution: Resolution): string {
  if (resolution === "day")
    return `on a usual ${WEEKDAYS[new Date(`${p.key.slice(0, 10)}T00:00:00Z`).getUTCDay()]}`;
  return resolution === "month" ? "on a usual month" : "on usual";
}

const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

/** The peak's tag: the multiple over the bar's usual to one decimal, and the page behind it or the usual it is against. */
function peakTag(
  value: number,
  usual: number,
  page: string | null,
  p: Point,
  resolution: Resolution,
): string {
  const multiple = (value / usual).toFixed(1);
  if (page !== null) return `${multiple}× ${page}`;
  if (resolution === "day") return `${multiple}× ${againstOf(p, resolution).slice(3)}`;
  return `${multiple}× a usual ${resolution === "hour" ? p.key.slice(11, 16) : "month"}`;
}

/** A page in the peak tag, cut to 20 characters so the tag stays inside the band on a phone. */
function shortPath(path: string | null): string | null {
  if (path === null || path.length <= 20) return path;
  return `${path.slice(0, 19)}…`;
}

/**
 * The look doc, The figure and the chart; R335, R341 to R344, R348: the Traffic tab's band: Visits
 * and Page views to pick, the total of the whole days and its change on the period before, the bars
 * of the whole buckets with today's apart, the dashed usual line and the peak's tag; and the figures
 * as a table for the page. Loading speed and the not-found share are Health figures and stay in the
 * CSV file; an address that names one reads as visits.
 */
export function renderTrafficTab(
  store: ReportingStore,
  site: string,
  range: ResolvedRange,
  now: Date,
  query: OkQuery,
): {
  readonly band: SafeHtml;
  readonly table: SafeHtml;
  readonly title: string;
  readonly estimate: boolean;
} {
  const shown = isCount(query.measure) ? query : { ...query, measure: DEFAULT_MEASURE };
  const chart = readTrafficChart(store, site, range, now, shown);
  const { figures, chosen, resolution, open, estimate, usuals } = chart;
  const path = sitePath(site);
  const noun = NOUN[resolution];
  const text = chosen.measure.text;
  const measures = figures
    .filter((f) => isCount(f.measure.name))
    .map((f) => ({
      label: f.measure.label,
      href: tabHref(path, query, query.tab, f.measure.name),
      current: f.measure.name === chosen.measure.name,
    }));
  const { peak, peakPoint, detail } = readPeak(
    store,
    site,
    range,
    now,
    chosen,
    resolution,
    open,
    usuals,
  );
  const bar = (p: Point, i: number): BandBar => {
    const usual = usuals[i] ?? null;
    return {
      key: p.key,
      date: p.label,
      tick: tickOf(p, resolution),
      value: p.pending ? null : p.value,
      figure: p.pending ? NOT_YET : formatPointWith(p, text),
      usual,
      change: p.value === null || p.pending ? null : changeOverUsual(p.value, usual),
      against: againstOf(p, resolution),
    };
  };
  const whole = chosen.points.slice(0, open).map(bar);
  const openPoint = chosen.points[open];
  const today: BandBar | null =
    openPoint === undefined
      ? null
      : {
          ...bar(openPoint, open),
          date: resolution === "month" ? `${formatMonth(openPoint.key)} so far` : "Today so far",
          tick: resolution === "month" ? tickOf(openPoint, resolution) : "Today",
          figure: formatPointWith(openPoint, text),
          usual: null,
          change: resolution === "day" ? chart.todayChange : null,
          against: "on usual",
        };
  // R339: the total's change against the equal period directly before, or "no earlier figures".
  const change = chosen.change.value;
  const days = Math.round((range.end.getTime() - range.start.getTime()) / DAY_MS);
  const stepped = query.end !== undefined;
  const dates = stepped
    ? html`<b>${daySpan(dayOf(range.start), dayOf(new Date(range.end.getTime() - 1)))}</b> `
    : null;
  // R39, R41: a change resting on estimates or on missing hours says so in words after it.
  const marks = [
    chosen.estimate || chosen.earlierEstimate ? plain("estimate") : null,
    chosen.change.partial ? plain("incomplete") : null,
  ].filter((m) => m !== null);
  const line =
    range.previous === null || typeof change !== "number"
      ? html`${dates}<span>${range.previous === null ? "no earlier figures" : change}</span>`
      : html`${dates}${bandChange(change, chosen.measure.fallIsBetter)} <span>on ${earlierName(days, query.range)}${marks.length === 0 ? "" : ` (${marks.join(", ")})`}</span>`;
  const total =
    chosen.total === null
      ? NO_DATA
      : markedHtml(text(chosen.total), chosen.estimate, chosen.partial);
  const peakText =
    peak === null || peakPoint === undefined
      ? null
      : peakTag(
          peak.value,
          peak.usual,
          resolution === "day" ? shortPath(detail.page?.path ?? null) : null,
          peakPoint,
          resolution,
        );
  const title = `${chosen.measure.label} per ${noun} for ${site}`;
  const { band, table } = renderBand({
    id: "traffic",
    measures,
    figure: total,
    line,
    bars: whole,
    today,
    after:
      openPoint === undefined
        ? []
        : chosen.points.slice(open + 1).map((p, i) => bar(p, open + 1 + i)),
    usual: chart.level === null ? null : { value: chart.level, noun },
    peak: peak === null || peakText === null ? null : { index: peak.index, text: peakText },
    fallIsBetter: chosen.measure.fallIsBetter,
    title,
    period: PERIOD[resolution],
    measure: chosen.measure.label,
  });
  return { band, table, title, estimate };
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
  const { figures, chosen, resolution, open, usuals } = readTrafficChart(
    store,
    site,
    range,
    now,
    query,
  );
  const before = range.previous === null ? [] : chosen.previousPoints;
  const count = Math.max(chosen.points.length, before.length);
  const digits = CSV_UNITS[chosen.measure.name].decimals;
  const at = (list: readonly Point[], i: number) => {
    const p = list[i];
    return p === undefined ? [null, null] : [p.key, p.pending ? null : round(p.value, digits)];
  };
  // R271: the peak the line under the chart names, with the figures it states.
  const { peak, peakPoint, detail } = readPeak(
    store,
    site,
    range,
    now,
    chosen,
    resolution,
    open,
    usuals,
  );
  const peakBlocks: CsvBlock[] =
    peak === null || peakPoint === undefined
      ? []
      : [
          {
            title: `Peak ${NOUN[resolution]}`,
            header: [
              "bucket",
              CSV_UNITS[chosen.measure.name].unit,
              "usual",
              "multiple",
              "page",
              "page_views",
              "page_usual",
              "referrer",
            ],
            rows: [
              [
                peakPoint.key,
                peak.value,
                peak.median,
                peak.multiple,
                detail.page?.path ?? null,
                detail.page?.now ?? null,
                detail.page?.usual ?? null,
                resolution === "hour" ? null : detail.referrer,
              ],
            ],
          },
        ];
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
    ...peakBlocks,
  ];
}
