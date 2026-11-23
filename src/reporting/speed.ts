// The Speed and cache sections of a site page: bytes served, cache hit ratio, the cache statuses and
// the browser-measured web vitals (R37, R39 to R43, R52).
import { floorDay, HOUR_MS } from "../collection/window";
import { percent } from "./bots";
import { datasetUnavailable, dayWindow, NO_DATA_NOTE, UNAVAILABLE_NOTE } from "./breakdowns";
import {
  ownLabel,
  peakOf,
  renderChart,
  renderChartCard,
  renderTable,
  type Threshold,
} from "./chart";
import { dueEnd } from "./due";
import { emptyNote, NOT_DUE_NOTE, type Section } from "./errors";
import { html, type SafeHtml } from "./escape";
import { renderExplain } from "./explain";
import type { ResolvedRange } from "./range";
import type { ReportingStore, VitalsDay } from "./read-store";
import { buildPoints, formatPointWith, formatValue, type Point } from "./series";
import { cacheStatusTerm, codeLabel, periodHead, plain, type TermKey, withTerm } from "./terms";

export const NO_VITALS_NOTE =
  "No browser-measured data has been stored for this site (it may have no browser-analytics tag).";
export const UNIT_NOTE =
  "Cloudflare does not document the unit of the browser timings. They are taken as microseconds and shown in milliseconds or seconds.";
export const NO_THRESHOLD_NOTE =
  "Page load time has no published threshold, so no line is drawn for it.";
export const MONTH_NOTE =
  "Each month shows the middle value of its daily figures, not a figure measured over the whole month.";

const BYTE_UNITS = [
  { name: "B", size: 1 },
  { name: "kB", size: 1_000 },
  { name: "MB", size: 1_000_000 },
  { name: "GB", size: 1_000_000_000 },
] as const;

function scaled(value: number, unit: number): string {
  if (unit === 0) return String(value > 0 ? Math.max(1, Math.round(value)) : Math.round(value));
  return String(Number((value / (BYTE_UNITS[unit]?.size ?? 1)).toFixed(2)));
}

/** The index of the decimal unit (B, kB, MB, GB) that writes `value` with a number below 1,000. */
export function byteUnit(value: number): number {
  let unit = 0;
  while (unit < BYTE_UNITS.length - 1 && Number(scaled(value, unit)) >= 1000) unit++;
  return unit;
}

/** `value` in the unit at index `unit`: whole bytes, or up to two decimals of kB, MB or GB. */
export function formatBytesIn(value: number, unit: number): string {
  if (value === 0) return "0 B";
  return `${scaled(value, unit)} ${BYTE_UNITS[unit]?.name ?? "B"}`;
}

/** Decimal units: 999 B, 1 kB, 1.5 MB. */
export function formatBytes(value: number): string {
  return formatBytesIn(value, byteUnit(value));
}

/** The median of the figures; null for none. */
export function median(values: readonly number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  const low = sorted[mid - 1] ?? 0;
  const high = sorted[mid] ?? 0;
  return sorted.length % 2 === 1 ? high : (low + high) / 2;
}

interface Metric {
  readonly id: string;
  /** The entry of the table of terms that names the metric. */
  readonly term: TermKey;
  /** The heading: the plain name, with the technical term in brackets where there is one. */
  readonly label: string;
  /** The plain name alone. */
  readonly name: string;
  /** The metric's name in the collector's run-log notes. */
  readonly runLabel: string;
  readonly pick: (day: VitalsDay) => number | null;
  /** From the stored figure to the displayed one. */
  readonly convert: (stored: number) => number;
  readonly text: (value: number) => string;
  /** The published "good" threshold in the displayed unit; null when there is none. */
  readonly threshold: Threshold | null;
}

const seconds = (v: number) => `${v.toFixed(2)} s`;
const millis = (v: number) => `${Math.round(v)} ms`;

export const METRICS: readonly Metric[] = [
  {
    id: "lcp",
    term: "speed",
    runLabel: "LCP",
    label: withTerm("speed"),
    name: plain("speed"),
    pick: (d) => d.lcpUs,
    convert: (v) => v / 1_000_000,
    text: seconds,
    threshold: { value: 2.5, label: `${plain("good")}: 2.5 s` },
  },
  {
    id: "inp",
    term: "responsiveness",
    runLabel: "INP",
    label: withTerm("responsiveness"),
    name: plain("responsiveness"),
    pick: (d) => d.inpUs,
    convert: (v) => v / 1_000,
    text: millis,
    threshold: { value: 200, label: `${plain("good")}: 200 ms` },
  },
  {
    id: "cls",
    term: "visualStability",
    runLabel: "CLS",
    label: withTerm("visualStability"),
    name: plain("visualStability"),
    pick: (d) => d.cls,
    convert: (v) => v,
    text: (v) => v.toFixed(3),
    threshold: { value: 0.1, label: `${plain("good")}: 0.1` },
  },
  {
    id: "page-load",
    term: "pageLoad",
    runLabel: "page load time",
    label: withTerm("pageLoad"),
    name: plain("pageLoad"),
    pick: (d) => d.pageLoadUs,
    convert: (v) => v / 1_000_000,
    text: seconds,
    threshold: null,
  },
];

type Window = { from: string; to: string; due: number };

const percentage = (v: number) => `${v.toFixed(1)}%`;

function bucketSections(
  store: ReportingStore,
  site: string,
  range: ResolvedRange,
  now: Date,
): Section {
  const resolution = range.resolution === "month" ? "month" : "day";
  const noun = resolution;
  const period = periodHead(resolution);
  const rows = store.cacheSeries(site, range.start, range.end, resolution === "month" ? 7 : 10);
  const dueHour = dueEnd(now, "hour");
  // R39: these charts are built from hours, so they are due as soon as one hour of the range is.
  const dueHours =
    (Math.min(range.end.getTime(), dueHour.getTime()) - range.start.getTime()) / HOUR_MS;
  if (dueHours <= 0) {
    const note = NOT_DUE_NOTE;
    return {
      estimate: false,
      markup: html`<section id="bytes">
<h2>${withTerm("bytes")}</h2>
<p>${note}</p>
</section>
<section id="cache-ratio">
<h2>${withTerm("cacheShare")}</h2>
<p>${note}</p>
</section>`,
    };
  }
  // The span is whole days, so that daily buckets line up whatever the range start is.
  const span = {
    start: floorDay(range.start),
    end: new Date(Math.max(range.end.getTime(), floorDay(range.start).getTime())),
  };
  const hours = new Map(rows.map((r) => [r.key, r.hours]));
  const estimateDays = new Set(store.estimateDays(site, range.start, range.end));
  const bytes = buildPoints(
    span,
    resolution,
    new Map(rows.map((r) => [r.key, r.bytes])),
    estimateDays,
    hours,
    dueHour,
  );
  // R37: a bucket with no requests has no ratio: a gap, never 0% and never a division. Cached
  // requests are summed from a separately sampled query and can exceed requests: the ratio is
  // clamped to 100% and that bucket is marked as an estimate (R41).
  const clamped = new Set<string>();
  const ratioValues = new Map<string, number>();
  for (const r of rows) {
    if (r.requests <= 0) continue;
    const value = (r.cachedRequests / r.requests) * 100;
    if (value > 100) clamped.add(r.key);
    ratioValues.set(r.key, Math.min(100, value));
  }
  const ratio = buildPoints(span, resolution, ratioValues, estimateDays, hours, dueHour).map((p) =>
    clamped.has(p.key) ? { ...p, estimate: true } : p,
  );
  const estimate = [bytes, ratio].some((ps) => ps.some((p) => p.estimate && p.value !== null));
  const unit = byteUnit(Math.max(0, ...bytes.map((p) => p.value ?? 0)));
  // One unit for the chart axis; each table cell and hover label is written in its own unit.
  const axisText = (v: number) => formatBytesIn(v, unit);
  const bytesFormat = (p: Point) => formatPointWith(p, formatBytes);
  const ratioFormat = (p: Point) => formatPointWith(p, percentage);
  return {
    estimate,
    markup: html`<section id="bytes">
<h2>${withTerm("bytes")}</h2>
${renderChartCard({
  readout: peakOf(bytes, bytesFormat),
  chart: renderChart({
    title: `${plain("bytes")}, ${site}, per ${noun}`,
    description: `Bar chart of data sent for ${site}, one bar per ${noun}. The same figures follow as a table.`,
    points: bytes,
    format: bytesFormat,
    axis: axisText,
  }),
  table: renderTable({
    caption: `${plain("bytes")} per ${noun}`,
    period,
    measure: plain("bytes"),
    points: bytes,
    format: bytesFormat,
  }),
  explain: {
    terms: ["bytes", "utc"],
    notes: [
      `Decimal units: 1 kB is 1,000 bytes; the chart axis is drawn in ${BYTE_UNITS[unit]?.name ?? "B"}, and each figure in the table is written in its own unit.`,
    ],
  },
})}
</section>
<section id="cache-ratio">
<h2>${withTerm("cacheShare")}</h2>
${renderChartCard({
  readout: peakOf(ratio, ratioFormat),
  chart: renderChart({
    title: `${plain("cacheShare")}, ${site}, per ${noun}`,
    description: `Bar chart of the share served by Cloudflare for ${site}, one bar per ${noun}. The same figures follow as a table.`,
    points: ratio,
    format: ratioFormat,
    axis: percentage,
    axisMax: 100,
  }),
  table: renderTable({
    caption: `${plain("cacheShare")} per ${noun}`,
    period,
    measure: plain("cacheShare"),
    points: ratio,
    format: ratioFormat,
  }),
  explain: {
    terms: ["cacheShare", "utc"],
    ...(ratio.some((p) => p.value === null && !p.pending)
      ? { notes: [`A ${noun} with no requests has no share and shows as no data.`] }
      : {}),
  },
})}
</section>`,
  };
}

function cacheStatusSection(store: ReportingStore, site: string, window: Window): Section {
  const result = store.breakdown(site, window.from, window.to, {
    edge: "cache",
    browser: null,
    rank: "edge",
    limit: Number.MAX_SAFE_INTEGER,
  });
  const days = result.edge.complete;
  if (days === 0) {
    return {
      estimate: false,
      markup: html`<section id="cache-status">
<h2>${withTerm("cacheStatuses")}</h2>
<p>${emptyNote(store, "daily_cache", site, window.due)}</p>
</section>`,
    };
  }
  const partial = days < window.due;
  const estimate = result.edge.sampled;
  const listed = result.rows.map((r) => ({
    label:
      r.value === ""
        ? { name: "(empty)", own: true }
        : { name: codeLabel("cache-status", r.value), own: false },
    requests: r.edge ?? 0,
  }));
  if (result.other !== null) {
    listed.push({ label: { name: "other", own: true }, requests: result.other.edge ?? 0 });
  }
  const total = listed.reduce((sum, r) => sum + r.requests, 0);
  const cell = (n: number) => formatValue(n, estimate, partial);
  const table = html`<div class="scroll">
<table>
<caption>Requests by how they were served for ${site}</caption>
<thead><tr><th scope="col">${plain("cacheStatus")}</th><th scope="col">${plain("requests")}</th><th scope="col">${plain("share")}</th></tr></thead>
<tbody>
${listed.map(
  (
    r,
  ) => html`<tr><th scope="row">${ownLabel(r.label)}</th><td>${cell(r.requests)}</td><td>${percent(r.requests, total, estimate, partial)}</td></tr>
`,
)}</tbody>
</table>
</div>
`;
  const statusTerms = result.rows.flatMap((r) => {
    const key = cacheStatusTerm(r.value);
    return key === undefined ? [] : [key];
  });
  const explain = renderExplain(
    ["cacheStatuses", "cacheStatus", "requests", "share", ...statusTerms],
    {
      scan: String(table),
    },
  );
  return {
    estimate,
    markup: html`<section id="cache-status">
<h2>${withTerm("cacheStatuses")}</h2>
${
  partial
    ? html`<p>Partial: Cloudflare data covers ${days} of ${window.due} whole days of this range.</p>\n`
    : null
}${
  listed.length === 0
    ? html`<p>${NO_DATA_NOTE}</p>\n`
    : html`${explain === null ? null : html`${explain}\n`}${table}`
}</section>`,
  };
}

/**
 * R42: whether the last successful vitals run recorded one metric as not provided: for every site
 * ("LCP unavailable: ..."), for this site ("<site>: LCP, INP, CLS unavailable (...)"), or the whole
 * site ("<site>: unavailable (...)"). The run log keeps the notes of one run joined with "; ".
 */
export function metricRefused(notes: string | null, site: string, runLabel: string): boolean {
  if (notes === null) return false;
  const prefix = `${site}: `;
  return notes.split("; ").some((note) => {
    if (note.startsWith(`${runLabel} unavailable: `)) return true;
    if (!note.startsWith(prefix)) return false;
    if (note.startsWith(`${prefix}unavailable (`)) return true;
    const end = note.indexOf(" unavailable (", prefix.length);
    return end >= 0 && note.slice(prefix.length, end).split(", ").includes(runLabel);
  });
}

function vitalsSection(
  store: ReportingStore,
  site: string,
  range: ResolvedRange,
  now: Date,
  window: Window,
): Section {
  const days = window.due === 0 ? [] : store.vitalsDays(site, window.from, window.to);
  const hasValue = days.some((d) => METRICS.some((m) => m.pick(d) !== null));
  const runNotes = store.runSummary("browser_vitals").lastSuccess?.unavailable ?? null;
  const refused = (m: Metric) => metricRefused(runNotes, site, m.runLabel);
  if (!hasValue) {
    const notes: string[] = [];
    if (window.due === 0) notes.push(NOT_DUE_NOTE);
    else if (datasetUnavailable(store, "browser_vitals", site, true)) notes.push(UNAVAILABLE_NOTE);
    else if (METRICS.some(refused)) {
      // Some metrics are not provided and the others have nothing in this range: say which is which.
      const empty = store.hasBreakdown(site, "browser_vitals") ? NO_DATA_NOTE : NO_VITALS_NOTE;
      return {
        estimate: false,
        markup: html`<section id="vitals">
<h2>${withTerm("webVitals")}</h2>
${METRICS.map(
  (m) => html`<h3>${m.label}</h3>
<p>${refused(m) ? UNAVAILABLE_NOTE : empty}</p>
`,
)}</section>`,
      };
    } else if (!store.hasBreakdown(site, "browser_vitals")) notes.push(NO_VITALS_NOTE);
    else notes.push(NO_DATA_NOTE);
    return {
      estimate: false,
      markup: html`<section id="vitals">
<h2>${withTerm("webVitals")}</h2>
${notes.map((n) => html`<p>${n}</p>\n`)}</section>`,
    };
  }
  const resolution = range.resolution === "month" ? "month" : "day";
  const length = resolution === "month" ? 7 : 10;
  const period = periodHead(resolution);
  const span = {
    start: floorDay(range.start),
    end: new Date(Math.max(range.end.getTime(), floorDay(range.start).getTime())),
  };
  const dueDay = dueEnd(now, "day");
  let estimate = false;
  const blocks = METRICS.map((m) => {
    const measured = days.some((d) => m.pick(d) !== null);
    if (!measured && refused(m)) {
      return html`<h3>${m.label}</h3>
<p>${UNAVAILABLE_NOTE}</p>
`;
    }
    const perBucket = new Map<string, number[]>();
    for (const d of days) {
      const stored = m.pick(d);
      if (stored === null) continue;
      const key = d.day.slice(0, length);
      perBucket.set(key, [...(perBucket.get(key) ?? []), m.convert(stored)]);
    }
    const values = new Map<string, number>();
    const stored = new Map<string, number>();
    for (const [key, list] of perBucket) {
      values.set(key, median(list) ?? 0);
      stored.set(key, list.length * 24);
    }
    const sampled = new Set(days.filter((d) => d.sampled && m.pick(d) !== null).map((d) => d.day));
    const points = buildPoints(span, resolution, values, sampled, stored, dueDay);
    estimate ||= points.some((p) => p.estimate && p.value !== null);
    const format = (p: Point) => formatPointWith(p, m.text);
    const title = `${m.name}, ${site}, per ${resolution}`;
    const line =
      m.threshold === null
        ? ""
        : `, with the published good threshold of ${m.threshold.label.slice(6)} as a line`;
    return html`<h3>${m.label}</h3>
${renderChartCard({
  readout: peakOf(points, format),
  chart: renderChart({
    title,
    description: `Bar chart of ${m.name.toLowerCase()} for ${site}, one bar per ${resolution}${line}. The same figures follow as a table.`,
    points,
    format,
    axis: m.text,
    ...(m.threshold === null ? {} : { threshold: m.threshold }),
  }),
  table: renderTable({
    caption: title,
    period,
    measure: plain(m.id === "cls" ? "percentile75Stable" : "percentile75"),
    points,
    format,
  }),
  explain: {
    terms: [
      m.term,
      "webVitals",
      m.id === "cls" ? "percentile75Stable" : "percentile75",
      "utc",
      ...(m.threshold === null ? [] : (["good"] as const)),
    ],
    notes: [
      ...(m.id === "cls" ? [] : [UNIT_NOTE]),
      ...(m.threshold === null ? [NO_THRESHOLD_NOTE] : []),
      ...(resolution === "month" ? [MONTH_NOTE] : []),
    ],
  },
})}
`;
  });
  return {
    estimate,
    markup: html`<section id="vitals">
<h2>${withTerm("webVitals")}</h2>
${blocks}</section>`,
  };
}

/** R37: bytes served, cache hit ratio and cache statuses, and the web vitals where stored. */
export function renderSpeed(
  store: ReportingStore,
  site: string,
  range: ResolvedRange,
  now: Date,
): { readonly markup: SafeHtml; readonly estimate: boolean } {
  const window = dayWindow(range, now);
  const summed =
    window.due === 0
      ? "No whole UTC day of this range has ended yet, so the figures on how requests were served and on speed in readers' browsers hold nothing. Data sent and the share served by Cloudflare are built from hours and show those that have ended."
      : `The figures on how requests were served and on speed in readers' browsers add up whole UTC days, ${window.from} up to, not including, ${window.to}.`;
  const buckets = bucketSections(store, site, range, now);
  const status = cacheStatusSection(store, site, window);
  const vitals = vitalsSection(store, site, range, now, window);
  return {
    estimate: buckets.estimate || status.estimate || vitals.estimate,
    markup: html`<section id="speed">
<h2>${plain("speedAndCache")}</h2>
<p>${summed}</p>
</section>
${buckets.markup}
${status.markup}
${vitals.markup}`,
  };
}
