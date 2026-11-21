// The Watched paths section of a site page: each configured path over time, split into successful
// and failed requests (R38, R39 to R43, R52). The label comes from configuration, never from the store.
import { truncate } from "../collection/daily-rules";
import { WATCHED_DATASET } from "../collection/watched";
import { floorDay } from "../collection/window";
import { dayWindow } from "./breakdowns";
import {
  ownLabel,
  peakOfSeries,
  renderChartCard,
  renderLegend,
  renderSeriesChart,
  renderSeriesTable,
} from "./chart";
import { dueEnd } from "./due";
import { emptyNote, type Section } from "./errors";
import { html, type SafeHtml } from "./escape";
import type { ResolvedRange } from "./range";
import type { ReportingStore, WatchedRow } from "./read-store";
import { buildPoints, formatValue } from "./series";

export const NO_WATCHED_NOTE =
  "No paths are watched for this site. Add some under the configuration key watchedPaths.";
export const NO_LONGER_WATCHED = "no longer watched";

/** A watched path of the configuration: the pattern (`path`, with a trailing `*` for a prefix) and its label. */
export interface WatchedConfig {
  readonly site: string;
  readonly path: string;
  readonly label: string;
}

interface Window {
  readonly from: string;
  readonly to: string;
  readonly due: number;
}

function kindOf(pattern: string): string {
  return pattern.endsWith("*") ? "prefix" : "exact";
}

function pathBlock(
  store: ReportingStore,
  site: string,
  range: ResolvedRange,
  now: Date,
  window: Window,
  watched: { readonly heading: SafeHtml; readonly pattern: string },
  rows: readonly WatchedRow[],
): Section {
  const { pattern } = watched;
  const head = html`<h3>${watched.heading}</h3>
<p>Pattern: <code>${pattern}</code> (${kindOf(pattern)} match)</p>
`;
  if (rows.length === 0) {
    return {
      estimate: false,
      markup: html`${head}<p>${emptyNote(store, WATCHED_DATASET, site, window.due)}</p>
`,
    };
  }
  // R31: daily up to 180 days, monthly beyond. A day is the finest a watched figure has.
  const resolution = range.resolution === "month" ? "month" : "day";
  const noun = resolution === "month" ? "month" : "day";
  // The span is whole days, so that daily buckets line up whatever the range start is.
  const span = {
    start: floorDay(range.start),
    end: new Date(Math.max(range.end.getTime(), floorDay(range.start).getTime())),
  };
  const stored = new Map(rows.map((r) => [r.key, r.days * 24]));
  const sampled = new Set(rows.filter((r) => r.sampled).map((r) => r.key));
  const dueDay = dueEnd(now, "day");
  const points = (pick: (r: WatchedRow) => number) =>
    buildPoints(
      span,
      resolution,
      new Map(rows.map((r) => [r.key, pick(r)])),
      sampled,
      stored,
      dueDay,
    );
  const succeeded = points((r) => r.succeeded);
  const failed = points((r) => r.failed);
  const days = rows.reduce((sum, r) => sum + r.days, 0);
  const partial = days < window.due;
  const estimate = rows.some((r) => r.sampled);
  const sum = (pick: (r: WatchedRow) => number) => rows.reduce((total, r) => total + pick(r), 0);
  const ok = sum((r) => r.succeeded);
  const bad = sum((r) => r.failed);
  const name = `${pattern}, ${site}`;
  return {
    estimate,
    markup: html`${head}<div class="scroll">
<table>
<caption>Total requests for ${pattern}, over ${days} of ${window.due} due days</caption>
<thead><tr><th scope="col">Outcome</th><th scope="col">Requests</th></tr></thead>
<tbody>
<tr><th scope="row">Successful (2xx, 3xx)</th><td>${formatValue(ok, estimate, partial)}</td></tr>
<tr><th scope="row">Failed (4xx, 5xx)</th><td>${formatValue(bad, estimate, partial)}</td></tr>
<tr><th scope="row">Total</th><td>${formatValue(ok + bad, estimate, partial)}</td></tr>
</tbody>
</table>
</div>
${renderChartCard({
  readout: peakOfSeries([{ points: succeeded }, { points: failed }]),
  chart: renderSeriesChart({
    title: `Requests for ${name}, per ${noun}`,
    description: `Stacked bar chart of successful and failed requests for ${name}, one bar per ${noun}. The same figures follow as a table.`,
    series: [
      { name: "successful", cls: "c2xx", points: succeeded },
      { name: "failed", cls: "c5xx", points: failed },
    ],
  }),
  legend: html`${renderLegend([
    { cls: "c2xx", label: "successful" },
    { cls: "c5xx", label: "failed" },
  ])}\n`,
  table: renderSeriesTable({
    caption: `Requests for ${name} per ${noun}`,
    period: resolution === "month" ? "Month (UTC)" : "Day (UTC)",
    series: [
      { name: "successful", points: succeeded },
      { name: "failed", points: failed },
    ],
  }),
})}
`,
  };
}

/** R38: each watched path of the site over the range, then the removed ones that still have history. */
export function renderWatched(
  store: ReportingStore,
  site: string,
  range: ResolvedRange,
  now: Date,
  configured: readonly WatchedConfig[],
): Section {
  const window = dayWindow(range, now);
  const resolution = range.resolution === "month" ? "month" : "day";
  const length = resolution === "month" ? 7 : 10;
  const byPattern = new Map<string, WatchedRow[]>();
  for (const row of store.watchedSeries(site, window.from, window.to, length)) {
    const list = byPattern.get(row.pattern);
    if (list === undefined) byPattern.set(row.pattern, [row]);
    else list.push(row);
  }
  // Collection stores the pattern cut and made well-formed; match on the same form.
  const own = configured
    .filter((w) => w.site === site)
    .map((w) => ({ ...w, path: truncate(w.path) }));
  const known = new Set<string>();
  const current = own.filter((w) => !known.has(w.path) && known.add(w.path));
  const removed = store.watchedPatterns(site).filter((p) => !known.has(p));
  const built = [
    ...current.map((w) =>
      pathBlock(
        store,
        site,
        range,
        now,
        window,
        { heading: html`${w.label}`, pattern: w.path },
        byPattern.get(w.path) ?? [],
      ),
    ),
    ...removed.map((pattern) =>
      pathBlock(
        store,
        site,
        range,
        now,
        window,
        { heading: ownLabel({ name: NO_LONGER_WATCHED, own: true }), pattern },
        byPattern.get(pattern) ?? [],
      ),
    ),
  ];
  const intro =
    current.length === 0
      ? html`<p>${NO_WATCHED_NOTE}</p>\n`
      : html`<p>Successful and failed requests per watched path, one bar per ${resolution}, from stored days.</p>\n`;
  return {
    estimate: built.some((b) => b.estimate),
    markup: html`<section id="watched">
<h2>Watched paths</h2>
${intro}${built.map((b) => html`${b.markup}`)}</section>`,
  };
}
