// The Errors section of a site page: status classes per day or month and the paths answered 404 or 5xx (R35, R39 to R43, R52).
import { floorDay } from "../collection/window";
import {
  datasetUnavailable,
  dayWindow,
  NO_DATA_NOTE,
  NOT_LISTED,
  TOP_LIMIT,
  UNAVAILABLE_NOTE,
} from "./breakdowns";
import {
  type ClassPoints,
  peakOfSeries,
  renderChartCard,
  renderClassTable,
  renderLegend,
  renderStackedChart,
  STATUS_CLASSES,
  type StatusClass,
  statusLabel,
} from "./chart";
import { dueEnd } from "./due";
import { html, type SafeHtml } from "./escape";
import { renderExplain } from "./explain";
import type { ResolvedRange } from "./range";
import { renderRanked } from "./ranked";
import type { ReportingStore, StatusRow } from "./read-store";
import { buildPoints, formatValue } from "./series";
import { periodHead, plain, type TermKey, withTerm } from "./terms";

export const NO_5XX_NOTE = "No server errors are stored for this range.";
export const NO_404_NOTE = "No addresses that were not found are stored for this range.";

const ROW_KEY: Readonly<Record<StatusClass, "s2xx" | "s3xx" | "s4xx" | "s5xx" | "sOther">> = {
  "2xx": "s2xx",
  "3xx": "s3xx",
  "4xx": "s4xx",
  "5xx": "s5xx",
  other: "sOther",
};

export interface Section {
  readonly markup: SafeHtml;
  readonly estimate: boolean;
}

export const NOT_DUE_NOTE = "No whole UTC day of this range has ended yet.";

/** The note of a section with nothing to show: nothing due yet, unavailable on the plan, or no data. */
export function emptyNote(
  store: ReportingStore,
  dataset: string,
  site: string,
  due: number,
): string {
  if (due === 0) return NOT_DUE_NOTE;
  return datasetUnavailable(store, dataset, site, true) ? UNAVAILABLE_NOTE : NO_DATA_NOTE;
}

/** One series of points per status class over the span of the range, from the stored status rows. */
export function statusPoints(
  rows: readonly StatusRow[],
  range: ResolvedRange,
  now: Date,
): ClassPoints {
  const resolution = range.resolution === "month" ? "month" : "day";
  // The span is whole days, so that daily buckets line up whatever the range start is.
  const span = {
    start: floorDay(range.start),
    end: new Date(Math.max(range.end.getTime(), floorDay(range.start).getTime())),
  };
  const stored = new Map(rows.map((r) => [r.key, r.days * 24]));
  const sampled = new Set(rows.filter((r) => r.sampled).map((r) => r.key));
  const dueDay = dueEnd(now, "day");
  return Object.fromEntries(
    STATUS_CLASSES.map((c) => {
      // A bucket with stored days and no row of a class counted none of it: zero, not a gap.
      const values = new Map(rows.map((r) => [r.key, r[ROW_KEY[c]]]));
      return [c, buildPoints(span, resolution, values, sampled, stored, dueDay)];
    }),
  ) as unknown as ClassPoints;
}

function statusSection(
  store: ReportingStore,
  site: string,
  range: ResolvedRange,
  now: Date,
  window: { from: string; to: string; due: number },
): Section {
  // R31: daily up to 180 days, monthly beyond. A day is the finest a status figure has.
  const resolution = range.resolution === "month" ? "month" : "day";
  const length = resolution === "month" ? 7 : 10;
  const rows: readonly StatusRow[] = store.statusSeries(site, window.from, window.to, length);
  if (rows.length === 0) {
    const note = emptyNote(store, "daily_statuses", site, window.due);
    return {
      estimate: false,
      markup: html`<section id="status">
<h2>${withTerm("statusClasses")}</h2>
<p>${note}</p>
</section>`,
    };
  }
  const points = statusPoints(rows, range, now);
  const noun = resolution === "month" ? "month" : "day";
  const estimate = rows.some((r) => r.sampled);
  return {
    estimate,
    markup: html`<section id="status">
<h2>${withTerm("statusClasses")}</h2>
${renderChartCard({
  readout: peakOfSeries(STATUS_CLASSES.map((c) => ({ points: points[c] }))),
  chart: renderStackedChart({
    title: `Requests by outcome, ${site}, per ${noun}`,
    description: `Stacked bar chart of requests by outcome for ${site}, one bar per ${noun}. The same figures follow as a table.`,
    points,
  }),
  legend: html`${renderLegend(STATUS_CLASSES.map((c) => ({ cls: `c${c}`, label: statusLabel(c) })))}\n`,
  table: renderClassTable({
    caption: `Requests by outcome per ${noun}`,
    period: periodHead(resolution),
    points,
  }),
  explain: {
    terms: [
      "statusClasses",
      "statusOk",
      "statusRedirected",
      "statusClient",
      "statusServer",
      "statusOther",
      "total",
      "utc",
    ],
    ...(resolution === "month" ? { notes: ["A month adds up its stored days."] } : {}),
  },
})}
</section>`,
  };
}

export function pathSection(
  store: ReportingStore,
  site: string,
  window: { from: string; to: string; due: number },
  list: {
    readonly id: string;
    readonly title: string;
    /** The entry of the table of terms that names the list. */
    readonly term: TermKey;
    /** The heading of the section: the title with its technical term in brackets. */
    readonly heading?: string;
    readonly name: string;
    readonly dataset: string;
    readonly empty: string;
    /** A builder's caveat, shown in the disclosure of the list when it has rows. */
    readonly note?: string;
  },
): Section {
  const result = store.breakdown(site, window.from, window.to, {
    edge: list.name,
    browser: null,
    rank: "edge",
    limit: TOP_LIMIT,
  });
  const days = result.edge.complete;
  if (days === 0) {
    const note = emptyNote(store, list.dataset, site, window.due);
    return {
      estimate: false,
      markup: html`<section id="${list.id}">
<h2>${list.heading ?? list.title}</h2>
<p>${note}</p>
</section>`,
    };
  }
  const partial = days < window.due;
  const estimate = result.edge.sampled;
  const notes = [
    ...(partial
      ? [`Partial: Cloudflare data covers ${days} of ${window.due} whole days of this range.`]
      : []),
  ];
  const table = renderRanked({
    name: list.title,
    caption: `${list.title} for ${site}, up to ${TOP_LIMIT}`,
    head: plain("path"),
    columns: [plain("requests")],
    rows: result.rows.map((r) => ({
      head: r.value,
      cells: [{ text: r.edge === null ? NOT_LISTED : formatValue(r.edge, estimate, partial) }],
      figure: r.edge,
    })),
    other: null,
    total: result.rows.reduce((sum, r) => sum + (r.edge ?? 0), 0) + (result.other?.edge ?? 0),
    estimate,
    partial,
  });
  const explain = renderExplain([list.term, "path", "requests", "share"], {
    notes: list.note === undefined ? [] : [list.note],
    scan: String(table),
  });
  const body =
    result.rows.length === 0
      ? html`<p>${list.empty}</p>\n`
      : html`${explain === null ? null : html`${explain}\n`}${table}`;
  return {
    estimate,
    markup: html`<section id="${list.id}">
<h2>${list.heading ?? list.title}</h2>
${notes.map((n) => html`<p>${n}</p>\n`)}${body}</section>`,
  };
}

/** R35: status classes over time and the paths answered 404 and 5xx. Lists cover whole due UTC days. */
export function renderErrors(
  store: ReportingStore,
  site: string,
  range: ResolvedRange,
  now: Date,
): { readonly markup: SafeHtml; readonly estimate: boolean } {
  const window = dayWindow(range, now);
  const summed =
    window.due === 0
      ? "No whole UTC day of this range has ended yet, so there is nothing to show below."
      : null;
  const built = [
    statusSection(store, site, range, now, window),
    pathSection(store, site, window, {
      id: "paths-404",
      title: plain("notFound"),
      term: "notFound",
      heading: withTerm("notFound"),
      name: "path_404",
      dataset: "daily_paths_404",
      empty: NO_404_NOTE,
    }),
    pathSection(store, site, window, {
      id: "paths-5xx",
      title: plain("failingAddresses"),
      term: "failingAddresses",
      heading: withTerm("failingAddresses"),
      name: "path_5xx",
      dataset: "daily_paths_5xx",
      empty: NO_5XX_NOTE,
    }),
  ];
  return {
    estimate: built.some((b) => b.estimate),
    markup: html`<section id="errors">
<h2>${plain("errorsAndLinks")}</h2>
${
  summed === null
    ? null
    : html`<p>${summed}</p>
`
}
</section>
${built.map((b) => html`${b.markup}\n`)}`,
  };
}
