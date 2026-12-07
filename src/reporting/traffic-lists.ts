// R161, R162, R164: what sits under the Traffic chart: the 8 pages with the most page views,
// referrers and countries side by side, and the hours grid. Only reads.

import { dayIso } from "../collection/store";
import { DAY_MS } from "../collection/window";
import {
  datasetUnavailable,
  dayWindow,
  displayValue,
  NO_DATA_NOTE,
  NO_REFERRERS_NOTE,
  PAGES_SPEC,
  TOP_LIMIT,
  UNAVAILABLE_NOTE,
} from "./breakdowns";
import { renderChange } from "./change-mark";
import { type CsvBlock, round } from "./csv";
import { dueEnd } from "./due";
import { emptyNote as datasetNote } from "./errors";
import { html, type SafeHtml } from "./escape";
import { busiest, busiestText, type Grid, hoursGrid, largestCell, stepOf, WEEKDAYS } from "./hours";
import { CHEVRON, readListing } from "./pages-list";
import { compareSite, markedChange, sumsOf } from "./path-changes";
import type { ResolvedRange } from "./range";
import type { BreakdownResult, BreakdownSpec, ReportingStore } from "./read-store";
import { renderRowTrend, type TrendUnit, trendUnit } from "./row-trend";
import { DEFAULT_MEASURE, isPagePath, type Query } from "./rules";
import { formatValueHtml, NOT_LISTED, type Point } from "./series";
import { toShares } from "./shares";
import { deviceWord, plain, statusWord } from "./terms";
import { sitePath, tabHref } from "./traffic";

type OkQuery = Extract<Query, { ok: true }>;

/** R161: the pages listed under the chart. */
export const SHOWN_PAGES = 8;
/** R162: the rows of each of the two lists. */
export const SHOWN_ROWS = 6;
/** R164: the grid shows for a range of at least this many days and at most the other. */
export const HOURS_FROM_DAYS = 7;
export const HOURS_TO_DAYS = 90;
const NO_EARLIER = "no earlier data";
const NO_WHOLE_DAY = "No whole UTC day of this range has ended yet.";

interface Built {
  readonly markup: SafeHtml;
  readonly estimate: boolean;
}

/** R120: the first day with stored data when it lies after the first day of the range, inside it. */
export function dataStartsOn(
  store: ReportingStore,
  site: string,
  range: ResolvedRange,
): string | null {
  const first = store.earliestHour(site);
  // "All" starts at the first stored day itself and has no range before it.
  if (first === null || range.previous === null) return null;
  // At the hour: a range that starts mid-day (24h, 7d) can hold the first stored hour late on its first day.
  const at = Date.parse(first);
  return at > range.start.getTime() && at < range.end.getTime() ? first.slice(0, 10) : null;
}

/** A figure, or "not listed" where the ranking list holds no row for the value. */
function figureText(figure: number | null, estimate: boolean, partial: boolean): SafeHtml {
  return figure === null ? html`${NOT_LISTED}` : formatValueHtml(figure, estimate, partial);
}

/** The wording of an empty card: why no row is listed. */
function emptyNote(
  store: ReportingStore,
  site: string,
  datasets: readonly string[],
  due: number,
  noReferrers: boolean,
): string {
  if (due === 0) return NO_WHOLE_DAY;
  if (datasets.some((d) => datasetUnavailable(store, d, site, true))) return UNAVAILABLE_NOTE;
  return noReferrers ? NO_REFERRERS_NOTE : NO_DATA_NOTE;
}

function head(title: string, unit: string, link: SafeHtml | null): SafeHtml {
  return html`<div class="card-head"><h2>${title} <span class="unit">${unit}</span></h2>${link}</div>
`;
}

/** The figure that ranks the rows and the days it rests on. */
function ranking(result: BreakdownResult, spec: BreakdownSpec) {
  const hasEdge = result.edge.complete > 0;
  const hasBrowser = result.browser.complete > 0;
  const byEdge = spec.rank === "edge" ? hasEdge : !hasBrowser;
  return {
    byEdge,
    days: byEdge ? result.edge : result.browser,
    figureOf: (edge: number | null, browser: number | null) => (byEdge ? edge : browser),
  };
}

/** R168: one bar per day (or week) of the page's stored days of the list that ranks the page list. */
function pageTrend(
  store: ReportingStore,
  site: string,
  source: string,
  path: string,
  range: ResolvedRange,
  window: { readonly from: string; readonly to: string },
): SafeHtml {
  const unit: TrendUnit = trendUnit(range) === "hour" ? "day" : trendUnit(range);
  const days = new Map(
    store.valueDays(site, source, path, window.from, window.to).map((d) => [d.day, d.n]),
  );
  const points: Point[] = [];
  for (
    let at = Date.parse(`${window.from}T00:00:00Z`);
    at < Date.parse(`${window.to}T00:00:00Z`);
    at += DAY_MS
  ) {
    const key = dayIso(new Date(at));
    points.push({
      key,
      label: key,
      value: days.get(key) ?? null,
      estimate: false,
      partial: false,
      pending: false,
    });
  }
  return renderRowTrend({ title: `${plain("pageViews")} per ${unit} for ${path}`, points, unit });
}

/** R161: the card of the 8 pages with the most page views. */
function renderPages(
  store: ReportingStore,
  site: string,
  query: OkQuery,
  range: ResolvedRange,
  now: Date,
  startsOn: string | null,
): Built {
  const window = dayWindow(range, now);
  const result = store.breakdown(site, window.from, window.to, PAGES_SPEC);
  const title = plain("pages");
  const unit = plain("pageViews").toLowerCase();
  const shown = result.rows.slice(0, SHOWN_PAGES);
  if (shown.length === 0) {
    const note = emptyNote(store, site, ["browser_paths", "daily_paths"], window.due, false);
    return {
      estimate: false,
      markup: html`<section id="top-pages" class="card">
${head(title, unit, null)}<p class="note">${note}</p>
</section>`,
    };
  }
  const { byEdge, days, figureOf } = ranking(result, PAGES_SPEC);
  // R120: a site whose data begins inside the range has nothing earlier to compare with.
  const comparison =
    startsOn !== null ? "no-earlier" : compareSite(store, site, range, PAGES_SPEC, window);
  const source =
    typeof comparison === "string"
      ? byEdge
        ? PAGES_SPEC.edge
        : PAGES_SPEC.browser
      : comparison.source;
  const sums =
    typeof comparison === "string"
      ? null
      : sumsOf(
          store,
          site,
          comparison,
          shown.map((r) => r.value),
        );
  const partial = days.complete < window.due;
  let estimate = days.sampled;
  const rows = shown.map((r) => {
    const figure = figureOf(r.edge, r.browser);
    let change: SafeHtml;
    if (comparison === "no-preceding") change = renderChange("no preceding range");
    else if (typeof comparison === "string") change = renderChange(NO_EARLIER);
    else {
      const sum = sums?.get(r.value);
      const [current, before] = [sum?.now ?? 0, sum?.before ?? 0];
      change =
        figure === null && before === 0
          ? renderChange(NOT_LISTED)
          : markedChange(comparison, current, before, partial && figure !== null);
      if (comparison.sampled) estimate = true;
    }
    const inner = html`<span class="trunc">${r.value}</span>
<span class="c-series">${source === null ? null : pageTrend(store, site, source, r.value, range, window)}</span>
<span class="c-views"><span class="visually-hidden">${plain("pageViews")}: </span>${figureText(figure, days.sampled, partial)}</span>
<span class="c-change"><span class="visually-hidden">${plain("change")}: </span>${change}</span>
`;
    return isPagePath(r.value)
      ? html`<a class="top-row" href="${tabHref(sitePath(site), query, "traffic", DEFAULT_MEASURE, query, r.value)}">${inner}</a>
`
      : html`<div class="top-row">${inner}</div>
`;
  });
  // The count is the Pages tab's own, read the same way, so the card and the tab agree.
  const count = String(readListing(store, site, window).rows.length);
  const link = html`<a class="all-link" href="${tabHref(sitePath(site), { ...query, page: undefined }, "pages")}">All ${count}<span class="all-long"> ${count === "1" ? "page" : "pages"}</span> →</a>`;
  return {
    estimate,
    markup: html`<section id="top-pages" class="card">
${head(title, unit, link)}${rows}</section>`,
  };
}

const LISTS: readonly {
  readonly id: "referrers" | "countries";
  readonly title: string;
  readonly label: string;
  readonly spec: BreakdownSpec;
  readonly datasets: readonly string[];
}[] = [
  {
    id: "referrers",
    title: plain("referrers"),
    label: plain("referrerHost"),
    spec: { edge: null, browser: "browser_referrer", rank: "browser", limit: TOP_LIMIT },
    datasets: ["browser_referrers"],
  },
  {
    id: "countries",
    title: plain("countries"),
    label: plain("country"),
    spec: { edge: "country", browser: "browser_country", rank: "browser", limit: TOP_LIMIT },
    datasets: ["browser_countries", "daily_countries"],
  },
];

/** The share bar's width class: the share of the top row, in steps of 5%. */
function widthClass(figure: number | null, largest: number): string {
  const pct = figure === null || largest <= 0 ? 0 : Math.min(100, (figure / largest) * 100);
  return `pw${Math.round(pct / 5) * 5}`;
}

/** R162: one list card: 6 rows with a soft share bar behind the name, the figure and the share; the rest of the list opens in place below them (R107). */
function renderList(
  store: ReportingStore,
  site: string,
  list: (typeof LISTS)[number],
  range: ResolvedRange,
  now: Date,
): Built {
  const window = dayWindow(range, now);
  const result = store.breakdown(site, window.from, window.to, list.spec);
  if (result.rows.length === 0 && result.other === null) {
    const noReferrers =
      list.id === "referrers" && !store.hasBreakdown(site, list.spec.browser ?? "");
    const note = emptyNote(store, site, list.datasets, window.due, noReferrers);
    return {
      estimate: false,
      markup: html`<section id="${list.id}" class="card">
${head(list.title, plain("pageViews").toLowerCase(), null)}<p class="note">${note}</p>
</section>`,
    };
  }
  const { byEdge, days, figureOf } = ranking(result, list.spec);
  // The unit is what is counted: page views, or requests for a site with no browser figures.
  const unit = (byEdge ? plain("requests") : plain("pageViews")).toLowerCase();
  const partial = days.complete < window.due;
  const total =
    result.rows.reduce((sum, r) => sum + (figureOf(r.edge, r.browser) ?? 0), 0) +
    (result.other === null ? 0 : (figureOf(result.other.edge, result.other.browser) ?? 0));
  const largest = Math.max(0, ...result.rows.map((r) => figureOf(r.edge, r.browser) ?? 0));
  const share = (figure: number | null) => {
    if (figure === null || total <= 0) return "";
    const pct = (figure / total) * 100;
    return pct > 0 && pct < 1 ? "<1%" : `${Math.round(pct)}%`;
  };
  // R108: "other" is no single value, so it has its share as text and no bar.
  const shareRow = (name: string, figure: number | null, rest: boolean, bar = true) =>
    html`<div class="share-row${rest ? " share-rest" : ""}"><span class="share-name">${bar ? html`<i class="${widthClass(figure, largest)}"></i>` : null}<span class="trunc">${name}</span></span><span class="c-views">${figureText(figure, days.sampled, partial)}</span><span class="c-share">${share(figure)}</span></div>
`;
  const all = [
    ...result.rows.map((r) => ({
      name: displayValue(list.id, r.value, site),
      figure: figureOf(r.edge, r.browser),
      bar: true,
    })),
    ...(result.other === null
      ? []
      : [
          {
            name: "other",
            figure: figureOf(result.other.edge, result.other.browser),
            bar: false,
          },
        ]),
  ];
  const rows = all.map((r, i) => shareRow(r.name, r.figure, i >= SHOWN_ROWS, r.bar));
  const rest = all.length - SHOWN_ROWS;
  const toggle = `more-${list.id}`;
  return {
    estimate: days.sampled,
    markup: html`<section id="${list.id}" class="card list-card">
${head(list.title, unit, null)}${
  rest > 0
    ? html`<input type="checkbox" id="${toggle}" class="more-toggle visually-hidden">
`
    : null
}${rows}${
  rest > 0
    ? html`<label class="more-row" for="${toggle}"><span class="when-closed">Show ${String(rest)} more</span><span class="when-open">Show fewer</span>${CHEVRON}</label>
`
    : null
}</section>`,
  };
}

/** R119: an average to one decimal place, with thousands grouped and no trailing ".0". */
export function formatAverage(value: number): string {
  const [whole = "0", tenth = "0"] = (Math.round(value * 10) / 10).toFixed(1).split(".");
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return tenth === "0" ? grouped : `${grouped}.${tenth}`;
}

const SHARE_CARDS: readonly {
  readonly id: "devices" | "browsers";
  readonly dataset: string;
  readonly spec: BreakdownSpec;
  readonly label: (stored: string) => string;
}[] = [
  {
    id: "devices",
    dataset: "daily_device_types",
    spec: { edge: "device_type", browser: null, rank: "edge", limit: TOP_LIMIT },
    label: deviceWord,
  },
  {
    id: "browsers",
    dataset: "daily_browser_families",
    spec: { edge: "browser_family", browser: null, rank: "edge", limit: TOP_LIMIT },
    // An empty or missing family has no name to give its share, so it joins Other.
    label: (stored) => (stored === "" || stored === "(none)" ? "Other" : stored),
  },
];

/** R163: the parts of a share card as the bar shows them: the largest named, the rest as Other, no 0%. */
function sharesOf(result: BreakdownResult, card: (typeof SHARE_CARDS)[number]) {
  return toShares([
    ...result.rows.map((r) => ({ label: card.label(r.value), n: r.edge ?? 0 })),
    ...(result.other === null ? [] : [{ label: "Other", n: result.other.edge ?? 0 }]),
  ]);
}

/** R163: one card of page views split into shares: one bar, and a legend that names each share and gives its percentage. */
function renderShareCard(
  store: ReportingStore,
  site: string,
  card: (typeof SHARE_CARDS)[number],
  range: ResolvedRange,
  now: Date,
): SafeHtml {
  const title = statusWord(card.dataset);
  const unit = plain("pageViews").toLowerCase();
  const window = dayWindow(range, now);
  const result = store.breakdown(site, window.from, window.to, card.spec);
  const shares = sharesOf(result, card);
  if (result.edge.complete === 0 || shares.length === 0) {
    const note = datasetNote(store, card.dataset, site, window.due);
    // R42: "not collected" only where a whole day has ended and none is stored.
    const collected = window.due === 0 || result.edge.complete > 0;
    return html`<section id="${card.id}" class="card share-card">
${head(title, unit, null)}<p class="note">${collected ? "" : "Not collected. "}${note}</p>
</section>`;
  }
  return html`<section id="${card.id}" class="card share-card">
${head(title, unit, null)}<div class="share-bar" aria-hidden="true">${shares.map((p, i) => html`<div class="fg${String(p.pct)} sh${String(i + 1)}"></div>`)}</div>
<ul class="share-legend">
${shares.map(
  (
    p,
    i,
  ) => html`<li><span class="sw sh${String(i + 1)}"></span>${p.label} <strong>${String(p.pct)}%</strong></li>
`,
)}</ul>
</section>`;
}

/** R119: the visually hidden table of the figures behind the grid. */
function hoursTable(grid: Grid): SafeHtml {
  return html`<div class="visually-hidden"><table>
<caption>Average visits per hour, by weekday and UTC hour</caption>
<thead><tr><th scope="col">Weekday</th>${Array.from({ length: 24 }, (_, h) => html`<th scope="col">${String(h).padStart(2, "0")}:00</th>`)}</tr></thead>
<tbody>
${grid.map((day, d) => html`<tr><th scope="row">${WEEKDAYS[d] ?? ""}</th>${day.map((v) => html`<td>${formatAverage(v)}</td>`)}</tr>\n`)}</tbody>
</table></div>`;
}

/** R119, R164: the hours grid card and the sentence naming the busiest stretch. */
function renderHours(
  store: ReportingStore,
  site: string,
  range: ResolvedRange,
  now: Date,
): SafeHtml {
  const title = html`<h2>When visitors come <span class="unit">visits, UTC</span></h2>`;
  const end = new Date(Math.min(range.end.getTime(), dueEnd(now, "hour").getTime()));
  const rows = end > range.start ? store.hourlySeries(site, range.start, end, 13) : [];
  const grid = hoursGrid(rows);
  const found = busiest(grid);
  if (found === null) {
    return html`<section id="hours" class="card">
<div class="card-head">${title}</div><p class="note">${NO_DATA_NOTE}</p>
</section>`;
  }
  const largest = largestCell(grid);
  const cells = grid.flatMap((day) =>
    day.map((v) => html`<div class="hc s${String(stepOf(v, largest) + 1)}"></div>`),
  );
  return html`<section id="hours" class="card hours">
<div class="card-head">${title}<p class="busiest">Busiest: <strong>${busiestText(found)}</strong></p></div>
<div class="hours-body" aria-hidden="true">
<div class="hours-days">${WEEKDAYS.map((d) => html`<span>${d}</span>`)}</div>
<div class="hours-grid">${cells}</div>
</div>
<div class="hours-axis" aria-hidden="true"><span class="axis-wide">00:00</span><span class="axis-wide">12:00</span><span class="axis-wide">23:00</span><span class="axis-phone">Mon 00:00</span><span class="axis-phone">Sun 23:00</span></div>
${hoursTable(grid)}</section>`;
}

/** R161, R162, R164: the lists under the Traffic chart. */
export function renderTrafficLists(
  store: ReportingStore,
  site: string,
  range: ResolvedRange,
  now: Date,
  query: OkQuery,
): Built {
  const startsOn = dataStartsOn(store, site, range);
  const days = (range.end.getTime() - range.start.getTime()) / DAY_MS;
  const pages = renderPages(store, site, query, range, now, startsOn);
  const lists = LISTS.map((l) => renderList(store, site, l, range, now));
  const hours =
    days >= HOURS_FROM_DAYS && days <= HOURS_TO_DAYS ? renderHours(store, site, range, now) : null;
  return {
    estimate: pages.estimate || lists.some((l) => l.estimate),
    markup: html`<div class="traffic-lists">
${pages.markup}
<div class="list-pair">
${lists.map((l) => html`${l.markup}\n`)}</div>
<div class="share-pair">
${SHARE_CARDS.map(
  (c) => html`${renderShareCard(store, site, c, range, now)}
`,
)}</div>
${hours}</div>`,
  };
}

/**
 * R173: the lists under the Traffic chart as the CSV writes them, from the same reads: the pages shown,
 * the whole of each ranked list the page holds, the shares and the hours grid where the page shows it.
 */
export function listBlocks(
  store: ReportingStore,
  site: string,
  range: ResolvedRange,
  now: Date,
): CsvBlock[] {
  const window = dayWindow(range, now);
  const ranked = (
    title: string,
    label: string,
    spec: BreakdownSpec,
    view: string,
    limit: number,
  ) => {
    const result = store.breakdown(site, window.from, window.to, spec);
    const { byEdge, figureOf } = ranking(result, spec);
    const unit = (byEdge ? plain("requests") : plain("pageViews"))
      .toLowerCase()
      .replaceAll(" ", "_");
    return {
      title,
      header: [label.toLowerCase().replaceAll(" ", "_"), unit],
      rows: [
        ...result.rows
          .slice(0, limit)
          .map((r) => [displayValue(view, r.value, site), figureOf(r.edge, r.browser)]),
        ...(limit === TOP_LIMIT && result.other !== null
          ? [["other", figureOf(result.other.edge, result.other.browser)]]
          : []),
      ],
    };
  };
  const blocks: CsvBlock[] = [
    ranked(plain("pages"), "path", PAGES_SPEC, "pages", SHOWN_PAGES),
    ...LISTS.map((l) => ranked(l.title, l.label, l.spec, l.id, TOP_LIMIT)),
  ];
  for (const card of SHARE_CARDS) {
    const result = store.breakdown(site, window.from, window.to, card.spec);
    blocks.push({
      title: statusWord(card.dataset),
      header: [card.id.slice(0, -1), "page_views", "share_pct"],
      rows:
        result.edge.complete === 0 ? [] : sharesOf(result, card).map((p) => [p.label, p.n, p.pct]),
    });
  }
  const days = (range.end.getTime() - range.start.getTime()) / DAY_MS;
  if (days >= HOURS_FROM_DAYS && days <= HOURS_TO_DAYS) {
    const end = new Date(Math.min(range.end.getTime(), dueEnd(now, "hour").getTime()));
    const rows = end > range.start ? store.hourlySeries(site, range.start, end, 13) : [];
    const grid = hoursGrid(rows);
    blocks.push({
      title: "Average visits per hour, by weekday and UTC hour",
      header: [
        "weekday",
        ...Array.from({ length: 24 }, (_, h) => `${String(h).padStart(2, "0")}:00`),
      ],
      rows:
        busiest(grid) === null
          ? []
          : grid.map((day, d) => [WEEKDAYS[d] ?? "", ...day.map((v) => round(v, 2))]),
    });
  }
  return blocks;
}
