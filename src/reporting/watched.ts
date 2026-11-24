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
import { renderExplain } from "./explain";
import type { ResolvedRange } from "./range";
import type { ReportingStore, WatchedRow } from "./read-store";
import { buildPoints, formatValue } from "./series";
import { periodHead, plain, type TermKey, withTerm } from "./terms";

export const NO_WATCHED_NOTE =
  "No addresses are watched for this site. Add some under the configuration key watchedPaths.";
export const NO_LONGER_WATCHED = plain("noLongerWatched");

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

/** R135: the two match kinds in plain words; a prefix pattern ends in `*`. */
function matchOf(pattern: string): string {
  return pattern.endsWith("*")
    ? `${plain("watchedPrefix")} ${pattern.slice(0, -1)}`
    : plain("watchedExact");
}

function pathBlock(
  store: ReportingStore,
  site: string,
  range: ResolvedRange,
  now: Date,
  window: Window,
  watched: { readonly heading: SafeHtml; readonly pattern: string; readonly removed: boolean },
  rows: readonly WatchedRow[],
): Section {
  const { pattern } = watched;
  const head = html`<h3>${watched.heading}</h3>
<p>Pattern: <code>${pattern}</code> (${matchOf(pattern)})</p>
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
  const table = html`<div class="tablebox">
<table>
<caption>Total requests for ${pattern}, over ${days} of ${window.due} whole days</caption>
<thead><tr><th scope="col">${plain("outcome")}</th><th scope="col">${plain("requests")}</th></tr></thead>
<tbody>
<tr><th scope="row">${withTerm("outcomeOk")}</th><td>${formatValue(ok, estimate, partial)}</td></tr>
<tr><th scope="row">${withTerm("outcomeFailed")}</th><td>${formatValue(bad, estimate, partial)}</td></tr>
<tr><th scope="row">${plain("total")}</th><td>${formatValue(ok + bad, estimate, partial)}</td></tr>
</tbody>
</table>
</div>
`;
  const tableExplain = renderExplain(
    [
      "watched",
      pattern.endsWith("*") ? "watchedPrefix" : "watchedExact",
      ...(watched.removed ? (["noLongerWatched"] as TermKey[]) : []),
      "outcome",
      "requests",
      "outcomeOk",
      "outcomeFailed",
      "total",
    ],
    { scan: String(table) },
  );
  return {
    estimate,
    markup: html`${head}${
      tableExplain === null
        ? null
        : html`${tableExplain}
`
    }${table}${renderChartCard({
      readout: peakOfSeries([{ points: succeeded }, { points: failed }]),
      chart: renderSeriesChart({
        title: `Requests for ${name}, per ${noun}`,
        description: `Stacked bar chart of successful and failed requests for ${name}, one bar per ${noun}. The same figures follow as a table.`,
        series: [
          { name: plain("outcomeOk").toLowerCase(), cls: "c2xx", points: succeeded },
          { name: plain("outcomeFailed").toLowerCase(), cls: "c5xx", points: failed },
        ],
      }),
      legend: html`${renderLegend([
        { cls: "c2xx", label: plain("outcomeOk").toLowerCase() },
        { cls: "c5xx", label: plain("outcomeFailed").toLowerCase() },
      ])}\n`,
      table: renderSeriesTable({
        caption: `Requests for ${name} per ${noun}`,
        period: periodHead(resolution),
        series: [
          {
            name: plain("outcomeOk").toLowerCase(),
            short: plain("outcomeOk").toLowerCase(),
            points: succeeded,
          },
          {
            name: plain("outcomeFailed").toLowerCase(),
            short: plain("outcomeFailed").toLowerCase(),
            points: failed,
          },
        ],
      }),
      explain: { terms: ["outcomeOk", "outcomeFailed", "total", "utc"] },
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
        { heading: html`${w.label}`, pattern: w.path, removed: false },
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
        { heading: ownLabel({ name: NO_LONGER_WATCHED, own: true }), pattern, removed: true },
        byPattern.get(pattern) ?? [],
      ),
    ),
  ];
  const intro = current.length === 0 ? html`<p>${NO_WATCHED_NOTE}</p>\n` : null;
  return {
    estimate: built.some((b) => b.estimate),
    markup: html`<section id="watched">
<h2>${withTerm("watched")}</h2>
${intro}${built.map((b) => html`${b.markup}`)}</section>`,
  };
}
