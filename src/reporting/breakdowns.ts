// The Pages, Referrers and Countries sections of a site page (R32 to R34, R39 to R42, R52).

import { isPlanRefusal } from "../collection/limits";
import { dayIso } from "../collection/store";
import { DAY_MS } from "../collection/window";
import { daySpan } from "./dates";
import { dueEnd } from "./due";
import { html, type SafeHtml } from "./escape";
import { renderExplain } from "./explain";
import {
  type Comparison,
  compareSite,
  estimateOf,
  markedChange,
  pathChangeText,
  sumsOf,
} from "./path-changes";
import type { ResolvedRange } from "./range";
import { type RankedCell, type RankedRow, renderRanked } from "./ranked";
import type { BreakdownResult, BreakdownSpec, ReportingStore } from "./read-store";
import { isPagePath } from "./rules";
import { changeClass, formatValue, NOT_LISTED } from "./series";
import { plain, type TermKey } from "./terms";

export { NOT_LISTED };

/** R32 to R34: each list shows this many rows before "other". */
export const TOP_LIMIT = 50;

export const UNAVAILABLE_NOTE = "The plan does not provide this view for this site.";
export const NO_REFERRERS_NOTE = "The figures counted by Cloudflare hold no referrers.";
export const NO_DATA_NOTE = "No data is stored for this range.";

export type BreakdownId = "pages" | "referrers" | "countries";

interface View {
  readonly id: BreakdownId;
  readonly title: string;
  readonly label: string;
  readonly spec: BreakdownSpec;
  /** The run-log dataset names whose "unavailable" notes concern each source. */
  readonly edgeDataset: string | null;
  readonly browserDataset: string;
  readonly edgeLabel: string;
  readonly browserLabel: string;
  /** The entries of the table of terms the list shows besides its figure heads: heading and row head. */
  readonly terms: readonly TermKey[];
}

/** The stored lists the Pages list is built from, and the one that ranks it. */
export const PAGES_SPEC: BreakdownSpec = {
  edge: "path",
  browser: "browser_path",
  rank: "browser",
  limit: TOP_LIMIT,
};

export const NO_PRECEDING = "no preceding range";

const VIEWS: readonly View[] = [
  {
    id: "pages",
    title: plain("pages"),
    label: plain("path"),
    spec: PAGES_SPEC,
    edgeDataset: "daily_paths",
    browserDataset: "browser_paths",
    edgeLabel: plain("viewsCloudflare"),
    browserLabel: plain("viewsBrowser"),
    terms: ["pages", "path"],
  },
  {
    id: "referrers",
    title: plain("referrers"),
    label: plain("referrerHost"),
    spec: { edge: null, browser: "browser_referrer", rank: "browser", limit: TOP_LIMIT },
    edgeDataset: null,
    browserDataset: "browser_referrers",
    edgeLabel: "",
    browserLabel: plain("viewsBrowser"),
    terms: ["referrers", "referrerHost"],
  },
  {
    id: "countries",
    title: plain("countries"),
    label: plain("country"),
    spec: { edge: "country", browser: "browser_country", rank: "edge", limit: TOP_LIMIT },
    edgeDataset: "daily_countries",
    browserDataset: "browser_countries",
    edgeLabel: plain("requests"),
    browserLabel: plain("viewsBrowser"),
    terms: ["countries", "country"],
  },
];

/**
 * R42: whether a successful run recorded the site as unavailable. The run log keeps the notes of
 * one run joined with "; ", each starting with the site.
 */
export function isUnavailable(reason: string | null, site: string): boolean {
  if (reason === null) return false;
  const note = `${site}: unavailable (`;
  return reason.startsWith(note) || reason.includes(`; ${note}`);
}

/**
 * R42: whether the plan does not provide a dataset for the site. A browser dataset says so in a
 * successful run's note. An edge dataset is a failed run whose reason is a limits refusal, newer
 * than any successful run; the caller has already found no complete day stored.
 */
export function datasetUnavailable(
  store: ReportingStore,
  dataset: string,
  site: string,
  edge: boolean,
): boolean {
  const runs = store.runSummary(dataset);
  if (isUnavailable(runs.lastSuccess?.unavailable ?? null, site)) return true;
  const failure = runs.lastFailure;
  if (!edge || failure === null || !isPlanRefusal(failure.reason)) return false;
  return runs.lastSuccess === null || failure.endedAt >= runs.lastSuccess.endedAt;
}

const REGION_NAMES = (() => {
  try {
    return new Intl.DisplayNames(["en"], { type: "region", fallback: "none" });
  } catch {
    return null;
  }
})();

/** R109: a two-letter code shown by its English name when the runtime knows one, else as itself. */
export function countryName(value: string): string {
  if (!/^[A-Za-z]{2}$/.test(value)) return value;
  try {
    return REGION_NAMES?.of(value.toUpperCase()) ?? value;
  } catch {
    return value;
  }
}

/**
 * R110: a referrer as a host: the scheme, the credentials, the port, the path, the query and the
 * fragment of a stored address are left off. A value that holds no host is shown as it is.
 */
export function referrerHost(value: string): string {
  const authority = value.replace(/^[a-z][a-z0-9+.-]*:\/\//i, "").split(/[/?#]/, 1)[0] ?? "";
  const host = authority.slice(authority.lastIndexOf("@") + 1).replace(/:\d*$/, "");
  // Anything that is not a host name or an address is junk, and is shown as stored.
  return /^(?:[\p{L}\p{N}][\p{L}\p{N}.-]*|\[[0-9a-f:.]+\])$/iu.test(host) ? host : value;
}

/** The label shown for a stored value: the empty referrer and the site's own host get words. */
export function displayValue(view: string, value: string, site: string): string {
  if (view === "referrers") {
    if (value === "(none)") return "direct";
    const host = referrerHost(value);
    if (host.toLowerCase() === site.toLowerCase()) return "internal";
    return host;
  }
  if (view === "countries") return value === "(none)" ? "unknown" : countryName(value);
  return value;
}

/**
 * The whole UTC days the lists add up (`YYYY-MM-DD`, `to` not included): from the first day of the
 * range up to the last day that is due, and how many that is. Today is never one of them.
 */
export function dayWindow(
  range: ResolvedRange,
  now: Date,
): { from: string; to: string; due: number } {
  const from = dayIso(range.start);
  const afterRange = Date.parse(`${dayIso(new Date(range.end.getTime() - 1))}T00:00:00Z`) + DAY_MS;
  const stop = Math.min(afterRange, dueEnd(now, "day").getTime());
  const due = Math.max(0, (stop - Date.parse(`${from}T00:00:00Z`)) / DAY_MS);
  return { from, to: dayIso(new Date(Math.max(stop, Date.parse(`${from}T00:00:00Z`)))), due };
}

/**
 * R97: said once per tab, above its first list, when the lists cover fewer days than the range:
 * "Lists cover complete days: 24 Oct to 20 Nov 2026", both days included. Null when the lists cover
 * the whole range, and when no day is complete (each section then says so itself).
 */
export function renderCoverage(
  range: ResolvedRange,
  now: Date,
  kind: "coverLists" | "coverFigures" = "coverLists",
): SafeHtml | null {
  const window = dayWindow(range, now);
  if (window.due === 0) return null;
  const lastDay = dayIso(new Date(Date.parse(`${window.to}T00:00:00Z`) - DAY_MS));
  const rangeLast = dayIso(new Date(range.end.getTime() - 1));
  if (lastDay >= rangeLast) return null;
  return html`<p class="coverage">${plain(kind)}: ${daySpan(window.from, lastDay)}</p>
`;
}

interface Section {
  readonly markup: SafeHtml;
  readonly estimate: boolean;
}

function cell(value: number | null, estimate: boolean, partial: boolean): string {
  return value === null ? NOT_LISTED : formatValue(value, estimate, partial);
}

/** R32: a path of the Pages list links to its view; a stored value no address can carry is plain text. */
function labelOf(
  view: View,
  value: string,
  site: string,
  pathLink?: (path: string) => string,
): SafeHtml | string {
  const text = displayValue(view.id, value, site);
  if (view.id !== "pages" || pathLink === undefined || !isPagePath(value)) return text;
  return html`<a href="${pathLink(value)}">${text}</a>`;
}

/**
 * R32: the change column of the Pages list, one cell per row of it: the change of the figure that
 * ranks the list, with its R41 marks. The sums of the preceding range are made in the database,
 * for the listed paths only.
 */
function pageChanges(
  store: ReportingStore,
  site: string,
  range: ResolvedRange,
  window: { from: string; to: string; due: number },
  result: BreakdownResult,
): {
  readonly cells: readonly RankedCell[];
  readonly other: RankedCell;
  /** R41: a change rests on a sampled day, on either side. */
  readonly estimate: boolean;
} | null {
  const empty: RankedCell = { text: "" };
  const changeCell = (text: string, shown: string, nopre = false): RankedCell => ({
    text: shown,
    cls: `c-change ${changeClass(text, nopre)}`,
  });
  const comparison: Comparison = compareSite(store, site, range, PAGES_SPEC, window);
  if (comparison === "no-data") return null;
  if (typeof comparison === "string") {
    const nopre = comparison === "no-preceding";
    const words = nopre ? NO_PRECEDING : "no earlier data";
    return {
      cells: result.rows.map(() => changeCell(words, words, nopre)),
      other: empty,
      estimate: false,
    };
  }
  // Both sums of a row cover the days that have a complete pair, whichever list the row came from.
  const sums = sumsOf(
    store,
    site,
    comparison,
    result.rows.map((r) => r.value),
  );
  const edgeRanks = comparison.source === PAGES_SPEC.edge;
  return {
    other: empty,
    estimate: estimateOf(comparison),
    cells: result.rows.map((r) => {
      const listed = (edgeRanks ? r.edge : r.browser) !== null;
      const sum = sums.get(r.value);
      const [now, earlier] = [sum?.now ?? 0, sum?.before ?? 0];
      // A value the ranking list holds on no day of the range, and no earlier figure to compare
      // with, is not listed, as its cell says.
      if (!listed && earlier === 0) return changeCell(NOT_LISTED, NOT_LISTED);
      return changeCell(pathChangeText(now, earlier), markedChange(comparison, now, earlier));
    }),
  };
}

/** R98: a list whose title is the selected tab's label has no heading repeating it. */
function headingOf(view: View, selected: string | undefined): SafeHtml | null {
  return view.title === selected
    ? null
    : html`<h2>${view.title}</h2>
`;
}

function buildView(
  store: ReportingStore,
  site: string,
  view: View,
  window: { from: string; to: string; due: number },
  range: ResolvedRange,
  selected: string | undefined,
  pathLink?: (path: string) => string,
): Section {
  const result: BreakdownResult = store.breakdown(site, window.from, window.to, view.spec);
  const hasEdge = result.edge.complete > 0;
  const hasBrowser = result.browser.complete > 0;
  const unavailable = (dataset: string | null) =>
    // Only read when neither source has data, so a refusal of either source explains the gap.
    dataset !== null && datasetUnavailable(store, dataset, site, true);
  const notes: string[] = [];
  if (!hasEdge && !hasBrowser) {
    if (unavailable(view.browserDataset) || unavailable(view.edgeDataset))
      notes.push(UNAVAILABLE_NOTE);
    // R33: for a site that never had browser referrers the edge data is no substitute.
    if (view.id === "referrers" && !store.hasBreakdown(site, view.spec.browser ?? ""))
      notes.push(NO_REFERRERS_NOTE);
    else if (!notes.includes(UNAVAILABLE_NOTE)) notes.push(NO_DATA_NOTE);
    return {
      estimate: false,
      markup: html`<section id="${view.id}">
${headingOf(view, selected)}${notes.map((n) => html`<p>${n}</p>\n`)}</section>`,
    };
  }
  if (view.edgeDataset !== null && !hasEdge && unavailable(view.edgeDataset)) {
    notes.push(`${UNAVAILABLE_NOTE} (figures counted by Cloudflare)`);
  }
  if (!hasBrowser && unavailable(view.browserDataset)) {
    notes.push(`${UNAVAILABLE_NOTE} (figures counted in readers' browsers)`);
  }
  const partialOf = (days: { complete: number }) => days.complete < window.due;
  const edgePartial = partialOf(result.edge);
  const browserPartial = partialOf(result.browser);
  for (const [days, name, partial] of [
    [result.edge, "Cloudflare", edgePartial],
    [result.browser, "browser", browserPartial],
  ] as const) {
    if (days.complete > 0 && partial) {
      notes.push(
        `Partial: ${name} data covers ${days.complete} of ${window.due} whole days of this range.`,
      );
    }
  }
  const estimate = (hasEdge && result.edge.sampled) || (hasBrowser && result.browser.sampled);
  const columns: string[] = [
    ...(hasEdge ? [view.edgeLabel] : []),
    ...(hasBrowser ? [view.browserLabel] : []),
  ];
  const figures = (edge: number | null, browser: number | null): RankedCell[] => [
    ...(hasEdge ? [{ text: cell(edge, result.edge.sampled, edgePartial) }] : []),
    ...(hasBrowser ? [{ text: cell(browser, result.browser.sampled, browserPartial) }] : []),
  ];
  // R32: only the Pages list has a change column.
  const changes = view.id === "pages" ? pageChanges(store, site, range, window, result) : null;
  if (changes !== null) columns.push(plain("change"));
  // R108: the shares are of the figure that ranks the list; a source with no data does not rank.
  const byEdge = view.spec.rank === "edge" ? hasEdge : !hasBrowser;
  const ranking = byEdge ? result.edge : result.browser;
  const figureOf = (edge: number | null, browser: number | null) => (byEdge ? edge : browser);
  const rankedRows: RankedRow[] = result.rows.map((r, i) => ({
    head: labelOf(view, r.value, site, pathLink),
    cells: [
      ...figures(r.edge, r.browser),
      ...(changes === null ? [] : [changes.cells[i] ?? { text: "" }]),
    ],
    figure: figureOf(r.edge, r.browser),
  }));
  const other: RankedRow | null =
    result.other === null
      ? null
      : {
          head: "other",
          cells: [
            ...figures(result.other.edge, result.other.browser),
            ...(changes === null ? [] : [changes.other]),
          ],
          figure: figureOf(result.other.edge, result.other.browser),
        };
  const listed = result.rows.length > 0 || other !== null;
  const total = [...rankedRows, ...(other === null ? [] : [other])].reduce(
    (sum, r) => sum + (r.figure ?? 0),
    0,
  );
  const table = renderRanked({
    name: view.title,
    caption: `${view.title} for ${site}, up to ${TOP_LIMIT}`,
    head: view.label,
    columns,
    rows: rankedRows,
    other,
    total,
    estimate: ranking.sampled,
    partial: partialOf(ranking),
  });
  const explain = renderExplain(
    [
      ...view.terms,
      "share",
      ...(hasEdge ? [view.id === "countries" ? "requests" : "viewsCloudflare"] : []),
      ...(hasBrowser ? ["viewsBrowser"] : []),
      ...(changes === null ? [] : ["change"]),
    ] as TermKey[],
    { scan: String(table) },
  );
  return {
    estimate: estimate || (listed && (changes?.estimate ?? false)),
    markup: html`<section id="${view.id}">
${headingOf(view, selected)}${notes.map((n) => html`<p>${n}</p>\n`)}${
  listed
    ? html`${explain === null ? null : html`${explain}\n`}${table}`
    : html`<p>${NO_DATA_NOTE}</p>\n`
}</section>`,
  };
}

/** R32 to R34: the named lists for the days of the range. Daily figures cover whole UTC days. */
export function renderBreakdowns(
  store: ReportingStore,
  site: string,
  range: ResolvedRange,
  now: Date,
  ids: readonly BreakdownId[],
  pathLink?: (path: string) => string,
  selected?: string,
): { readonly markup: SafeHtml; readonly estimate: boolean } {
  const window = dayWindow(range, now);
  const summed =
    window.due === 0
      ? "No whole UTC day of this range has ended yet, so the lists below hold no figures."
      : null;
  const built = VIEWS.filter((view) => ids.includes(view.id)).map((view) =>
    buildView(store, site, view, window, range, selected, pathLink),
  );
  return {
    estimate: built.some((b) => b.estimate),
    markup: html`${
      summed === null
        ? null
        : html`<p>${summed}</p>
`
    }
${built.map((b) => html`${b.markup}\n`)}`,
  };
}
