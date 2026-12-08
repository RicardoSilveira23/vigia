// The Health tab: one card per check, then the sections in a fixed order (R166, R167), from the
// rating the overview and the status line read too (R58, R67). Only reads.
import { truncate } from "../collection/daily-rules";
import { WATCHED_DATASET } from "../collection/watched";
import { floorDay } from "../collection/window";
import { datasetUnavailable, dayWindow, NO_DATA_NOTE, UNAVAILABLE_NOTE } from "./breakdowns";
import { renderChange } from "./change-mark";
import {
  type ClassPoints,
  renderClassTable,
  renderStackedChart,
  STATUS_CLASSES,
  statusLabel,
} from "./chart";
import {
  type Check,
  type CheckId,
  notMeasuredReason,
  type RangeFigures,
  type Rating,
  rateChecks,
  THRESHOLDS,
} from "./checks";
import { type CsvBlock, round } from "./csv";
import { daySpan, formatDayShort, timeAs } from "./dates";
import { dueEnd } from "./due";
import { emptyNote, NOT_DUE_NOTE, type Section, statusPoints } from "./errors";
import { html, type SafeHtml } from "./escape";
import { roundBase } from "./explain";
import type { ResolvedRange, Span } from "./range";
import type { ReportingStore, VitalsDay } from "./read-store";
import {
  buildPoints,
  changeValue,
  formatNumber,
  formatValueHtml,
  NOT_LISTED,
  NOT_YET,
  type Point,
} from "./series";
import { formatBytes, METRICS, median, metricRefused, NO_VITALS_NOTE } from "./speed";
import { renderState, renderStateMark, type State } from "./state-mark";
import { periodHead } from "./terms";
import { NO_LONGER_WATCHED, NO_WATCHED_NOTE, type WatchedConfig } from "./watched";

/** The most rows a Health list shows. */
export const HEALTH_ROWS = 5;
export const NO_BLOCKED_ROWS_NOTE =
  "No requests stopped by security rules are stored for this range.";
export const NO_404_ROWS_NOTE = "No addresses that were not found are stored for this range.";
export const NO_5XX_ROWS_NOTE = "No server errors are stored for this range.";
export const NO_AGENTS_NOTE = "No names given by visitors are stored for this range.";
export const NO_AGENT_NAME = "(empty)";

/** R137: the check's share in percent, clamped to 0 to 100 like its figure; null when it has none. */
function shareOf(check: Check, figures: RangeFigures): number | null {
  if (check.rating === "none") return null;
  if (check.id === "errors") {
    const source = figures.status;
    if (source === null || source === "unavailable") return null;
    const requests = source.days.reduce((n, d) => n + d.requests, 0);
    const errors = source.days.reduce((n, d) => n + d.serverErrors, 0);
    return requests <= 0 ? null : (Math.min(errors, requests) / requests) * 100;
  }
  if (check.id === "notFound") {
    const source = figures.notFound;
    if (source === undefined || source === null || source === "unavailable") return null;
    return source.requests <= 0
      ? null
      : (Math.min(source.notFoundCount, source.requests) / source.requests) * 100;
  }
  if (check.id === "blocked") {
    const source = figures.blocked;
    if (source === null || source === "unavailable" || source.requests <= 0) return null;
    return (Math.min(source.blocked, source.requests) / source.requests) * 100;
  }
  if (check.id === "cache") {
    const source = figures.cache;
    if (source === null || source === "unavailable" || source.requests <= 0) return null;
    return (Math.min(source.cached, source.requests) / source.requests) * 100;
  }
  return null;
}

/** R137, R153: the check's share as a count in words, or null when it has no share. */
export function shareWords(check: Check, figures: RangeFigures): string | null {
  const share = shareOf(check, figures);
  return share === null ? null : roundBase(share);
}

// ---------------------------------------------------------------------------------------------
// The cards (R166)

export interface HealthCard {
  readonly id: CheckId;
  readonly name: string;
  /** The technical term in brackets; empty when there is none. */
  readonly term: string;
  readonly rating: Rating;
  readonly word: string;
  readonly value: string;
  readonly note: string;
}

/** The cards in the order of the board; each is made of one check of `rateChecks`. */
const CARD_ORDER: readonly {
  readonly id: CheckId;
  readonly name: string;
  readonly term: string;
}[] = [
  { id: "notFound", name: "Pages not found", term: "(status 404)" },
  { id: "errors", name: "Server errors", term: "(status 500 to 599)" },
  { id: "speed", name: "Loading speed", term: "(LCP)" },
  { id: "responsiveness", name: "Responsiveness", term: "(INP)" },
  { id: "visualStability", name: "Layout shift", term: "(CLS)" },
  { id: "cache", name: "Served from cache", term: "(cache hit share)" },
  { id: "blocked", name: "Blocked or challenged", term: "(security actions)" },
  { id: "watched", name: "Watched paths", term: "" },
];

const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/** The earlier range's shares of 404 and 5xx requests, in percent; null where it has none. */
function previousShares(
  store: ReportingStore,
  site: string,
  range: ResolvedRange,
  now: Date,
): { readonly notFound: number | null; readonly errors: number | null } {
  const none = { notFound: null, errors: null };
  if (range.previous === null) return none;
  const window = dayWindow({ ...range, ...range.previous, previous: null }, now);
  if (window.due === 0) return none;
  const found = store.checkFigures(site, window.from, window.to);
  const requests = found.days.reduce((n, d) => n + d.requests, 0);
  if (requests <= 0) return none;
  const counts = new Map(
    store.valueDays(site, "status", "404", window.from, window.to).map((d) => [d.day, d.n ?? 0]),
  );
  return {
    notFound: (found.days.reduce((n, d) => n + (counts.get(d.day) ?? 0), 0) / requests) * 100,
    errors: (found.days.reduce((n, d) => n + d.serverErrors, 0) / requests) * 100,
  };
}

/** "about 23 in every 1,000 requests" with the earlier share in the same base: ", up from 16". */
function withEarlier(words: string, earlier: number | null): string {
  const base = /^about ([\d,]+) in every ([\d,]+) /.exec(words);
  if (base === null || earlier === null) return words;
  const [now, per] = [
    Number((base[1] ?? "").replace(/,/g, "")),
    Number((base[2] ?? "").replace(/,/g, "")),
  ];
  const before = Math.round((earlier / 100) * per);
  if (before === now) return words;
  return `${words}, ${before > now ? "down" : "up"} from ${before.toLocaleString("en-US")}`;
}

/** The rating a figure of the check would get: the check's own rater, fed the figure alone. */
function stateAt(id: CheckId, value: number): Rating {
  const per = 1_000_000;
  const empty: RangeFigures = {
    status: null,
    blocked: null,
    speed: null,
    cache: null,
    collection: { missing: 0, first: null },
  };
  const figures: RangeFigures =
    id === "errors"
      ? {
          ...empty,
          status: {
            days: [{ day: "2000-01-01", requests: per, serverErrors: (value / 100) * per }],
          },
        }
      : id === "notFound"
        ? { ...empty, notFound: { requests: per, notFoundCount: (value / 100) * per } }
        : id === "blocked"
          ? { ...empty, blocked: { requests: per, blocked: (value / 100) * per } }
          : id === "cache"
            ? { ...empty, cache: { requests: per, cached: (value / 100) * per } }
            : id === "speed"
              ? { ...empty, speed: { median: value } }
              : id === "responsiveness"
                ? { ...empty, inp: { median: value } }
                : { ...empty, cls: { median: value } };
  return rateChecks(figures).find((c) => c.id === id)?.rating ?? "none";
}

/**
 * A figure to `digits` decimals, such that rated again with the same thresholds it gives the card's
 * own state: the nearest rounding when that holds, else the one that stays inside the band.
 */
export function displayed(id: CheckId, value: number, digits: number, rating: Rating): number {
  const scale = 10 ** digits;
  const candidates = [
    Math.round(value * scale) / scale,
    Math.floor(value * scale + 1e-9) / scale,
    Math.ceil(value * scale - 1e-9) / scale,
  ].sort((x, y) => Math.abs(x - value) - Math.abs(y - value));
  return candidates.find((c) => stateAt(id, c) === rating) ?? candidates[0] ?? value;
}

function cardOf(
  spec: (typeof CARD_ORDER)[number],
  check: Check,
  figures: RangeFigures,
  earlier: ReturnType<typeof previousShares>,
): HealthCard {
  const base = { id: spec.id, name: spec.name, term: spec.term };
  if (check.rating === "none") {
    const reason = notMeasuredReason(check);
    return {
      ...base,
      rating: "none",
      word: check.word,
      value: check.word,
      note: reason === "" ? "Not measured." : `${capital(reason)}.`,
    };
  }
  const words = shareWords(check, figures);
  const share = shareOf(check, figures);
  const good = check.rating === "good";
  const make = (value: string, note: string): HealthCard => ({
    ...base,
    rating: check.rating,
    word: check.word,
    value,
    note,
  });
  switch (spec.id) {
    case "notFound":
      return make(
        `${displayed(spec.id, share ?? 0, 1, check.rating).toFixed(1)}%`,
        `${capital(withEarlier(words ?? "none", earlier.notFound))}.`,
      );
    case "errors":
      return make(
        share === null ? check.figure : `${displayed(spec.id, share, 1, check.rating).toFixed(1)}%`,
        `${capital(withEarlier(words ?? "none", earlier.errors))}.`,
      );
    case "speed": {
      const v = displayed(
        spec.id,
        figures.speed === null || figures.speed === "unavailable" ? 0 : figures.speed.median,
        1,
        check.rating,
      );
      return make(
        `${v.toFixed(1)} s`,
        `The main content shows within ${v.toFixed(1)} s for 3 visits in 4.`,
      );
    }
    case "responsiveness": {
      const v = displayed(
        spec.id,
        figures.inp === undefined || figures.inp === null || figures.inp === "unavailable"
          ? 0
          : figures.inp.median,
        0,
        check.rating,
      );
      return make(`${v} ms`, `Clicks and taps answer within ${v} ms for 3 in 4.`);
    }
    case "visualStability": {
      const v = displayed(
        spec.id,
        figures.cls === undefined || figures.cls === null || figures.cls === "unavailable"
          ? 0
          : figures.cls.median,
        2,
        check.rating,
      );
      return make(
        v.toFixed(2),
        good
          ? "The page barely moves while it loads."
          : "The page moves noticeably while it loads.",
      );
    }
    case "cache":
      return make(
        `${displayed(spec.id, share ?? 0, 0, check.rating)}%`,
        `Cloudflare answers ${words ?? "none"} itself.`,
      );
    case "blocked":
      return make(
        `${displayed(spec.id, share ?? 0, 1, check.rating).toFixed(1)}%`,
        words === "none" ? "None were stopped." : `${capital(words ?? "none")} were stopped.`,
      );
    default:
      return make(
        check.figure,
        good
          ? "Every watched path answered without many server errors."
          : `${check.sentence.replace(/^A watched path answered with server errors: /, "")} answered with many server errors.`,
      );
  }
}

/** R166: the cards in the order of the board, each from its rated check. */
export function healthCards(
  store: ReportingStore,
  site: string,
  range: ResolvedRange,
  now: Date,
  figures: RangeFigures,
  checks: readonly Check[],
): HealthCard[] {
  const earlier = previousShares(store, site, range, now);
  const cards: HealthCard[] = [];
  for (const spec of CARD_ORDER) {
    const check = checks.find((c) => c.id === spec.id);
    if (check !== undefined) cards.push(cardOf(spec, check, figures, earlier));
  }
  return cards;
}

function renderCard(card: HealthCard): SafeHtml {
  // R166: a card is not a link: everything about the check is already on this page.
  return html`<div id="check-${card.id}" class="hl-check hl-${card.rating}">
<span class="hl-state hl-s-${card.rating}">${renderState(card.rating, card.word)}</span>
<span class="hl-name">${card.name}${card.term === "" ? null : html` <span class="hl-unit">${card.term}</span>`}</span>
<span class="hl-value">${card.value}</span>
<span class="hl-muted check-note">${card.note}</span>
</div>
`;
}

/** Every state that has cards, worst first, the mark on the worst: "2 bad · 2 warnings · 4 good". */
export function renderHeading(cards: readonly HealthCard[], range: ResolvedRange): SafeHtml {
  const count = (state: State) => cards.filter((c) => c.rating === state).length;
  const worst: State | null = count("bad") > 0 ? "bad" : count("warn") > 0 ? "warn" : null;
  const bad = count("bad");
  const warn = count("warn");
  const text = worst === "bad" ? `${bad} bad` : `${warn} warning${warn === 1 ? "" : "s"}`;
  const first = range.start.toISOString().slice(0, 10);
  const last = new Date(range.end.getTime() - 1).toISOString().slice(0, 10);
  const counts = [
    worst === "bad" && warn > 0 ? `${warn} warning${warn === 1 ? "" : "s"}` : null,
    count("good") > 0 ? `${count("good")} good` : null,
  ].filter((p) => p !== null);
  return html`<div class="hl-title">
<h1>Health</h1>
${worst === null ? null : html`<span class="hl-state hl-s-${worst}">${renderStateMark(worst, text)}</span>\n`}<span class="hl-muted">${worst === null ? "" : "· "}${counts.map((c) => `${c} · `).join("")}${daySpan(first, last)}</span>
</div>
`;
}

// ---------------------------------------------------------------------------------------------
// The sections (R167)

type Window = { from: string; to: string; due: number };

function card(id: string | null, cls: string, body: SafeHtml): SafeHtml {
  return html`<section${id === null ? null : html` id="${id}"`} class="hl-card ${cls}">
${body}</section>
`;
}

function empty(note: string): SafeHtml {
  return html`<p class="hl-note">${note}</p>
`;
}

/** R74: the legend of the chart: a square in each class's bar colour, each with its word. */
function answersLegend(other: boolean, pending: boolean): SafeHtml {
  const item = (cls: string, label: string) =>
    html`<li><span class="dot sq ${cls}"></span>${label}</li>
`;
  return html`<ul class="legend">
${item("c2xx", "Successful (2xx)")}${item("c3xx", "Redirected (3xx)")}${item("c4xx", "Not found and other client errors (4xx)")}${item("c5xx", "Server errors (5xx)")}${
  other
    ? html`<li><span class="dot cother"></span>${statusLabel("other")}</li>
`
    : null
}${
  pending
    ? html`<li><span class="dot k-pending"></span>${NOT_YET}</li>
`
    : null
}</ul>`;
}

/** "1 server error", "2 server errors". */
function count(n: number, noun: string): string {
  return `${formatNumber(n)} ${noun}${n === 1 ? "" : "s"}`;
}

function answersPerDay(
  store: ReportingStore,
  site: string,
  range: ResolvedRange,
  now: Date,
  window: Window,
): Section {
  const resolution = range.resolution === "month" ? "month" : "day";
  const noun = resolution;
  const heading = html`<h2>Answers per day <span class="hl-unit">requests by status class</span></h2>`;
  const rows = store.statusSeries(site, window.from, window.to, resolution === "month" ? 7 : 10);
  if (rows.length === 0) {
    return {
      estimate: false,
      markup: card(
        "errors",
        "hl-flow",
        html`<div class="hl-head">${heading}</div>
${empty(emptyNote(store, "daily_statuses", site, window.due))}`,
      ),
    };
  }
  const points: ClassPoints = statusPoints(rows, range, now);
  // The date ticks under the axis read "27 Oct", without the weekday.
  const ticked = (list: readonly Point[]) =>
    resolution === "day" ? list.map((p) => ({ ...p, tick: formatDayShort(p.key) })) : list;
  const tickedPoints = Object.fromEntries(
    STATUS_CLASSES.map((c) => [c, ticked(points[c])]),
  ) as unknown as ClassPoints;
  // The latest bucket with figures, as the reading until the pointer reads another.
  const heads = points["2xx"];
  let at = heads.length - 1;
  while (at > 0 && (heads[at]?.pending === true || heads[at]?.value === null)) at--;
  const sum = (c: (typeof STATUS_CLASSES)[number]) => points[c][at]?.value ?? 0;
  const head = heads[at];
  const total = STATUS_CLASSES.reduce((n, c) => n + sum(c), 0);
  const readout =
    head === undefined || head.value === null
      ? html`No data in this range`
      : html`${timeAs(head.key, head.label)}: ${count(total, "request")}, ${count(sum("4xx"), "client error")}, ${count(sum("5xx"), "server error")}`;
  const other = rows.some((r) => r.sOther > 0);
  const chart = renderStackedChart({
    title: `Requests by outcome, ${site}, per ${noun}`,
    description: `Stacked bar chart of requests by outcome for ${site}, one bar per ${noun}. The same figures follow as a table.`,
    points: tickedPoints,
    stretch: true,
  });
  return {
    estimate: rows.some((r) => r.sampled),
    markup: card(
      "errors",
      "hl-flow",
      html`<div class="chart-card hl-chart">
<div class="hl-head">${heading}<p class="chart-readout" aria-live="polite">${readout}</p></div>
${chart}
${answersLegend(
  other,
  heads.some((p) => p.pending),
)}
<details class="visually-hidden">
<summary>Figures</summary>
${renderClassTable({ caption: `Requests by outcome per ${noun}`, period: periodHead(resolution), points })}
</details>
</div>
`,
    ),
  };
}

const row = (head: SafeHtml | string, count: SafeHtml | string, mono = false): SafeHtml =>
  html`<li class="hl-row"><span class="hl-trunc${mono ? " hl-mono" : ""}"${mono && typeof head === "string" ? html` title="${head}"` : null}>${head}</span><span class="hl-num">${count}</span></li>
`;

function pathCard(
  store: ReportingStore,
  site: string,
  window: Window,
  list: { title: string; name: string; dataset: string; empty: string },
): Section {
  const heading = html`<h2>${list.title} <span class="hl-unit">requests</span></h2>`;
  const result = store.breakdown(site, window.from, window.to, {
    edge: list.name,
    browser: null,
    rank: "edge",
    limit: HEALTH_ROWS,
  });
  const days = result.edge.complete;
  if (days === 0) {
    return {
      estimate: false,
      markup: card(
        null,
        "hl-list",
        html`${heading}${empty(emptyNote(store, list.dataset, site, window.due))}`,
      ),
    };
  }
  const partial = days < window.due;
  const estimate = result.edge.sampled;
  const body =
    result.rows.length === 0
      ? empty(list.empty)
      : html`<ul class="hl-rows">
${result.rows.slice(0, HEALTH_ROWS).map((r) => row(r.value, r.edge === null ? NOT_LISTED : formatValueHtml(r.edge, estimate, partial)))}</ul>
`;
  return { estimate, markup: card(null, "hl-list", html`${heading}${body}`) };
}

/** The label, unit and good end of each vital in the Speed section. */
const VITALS = [
  {
    id: "lcp",
    name: "Loading speed",
    term: "(LCP)",
    good: THRESHOLDS.speed.warnSeconds,
    goodText: `${THRESHOLDS.speed.warnSeconds} s`,
    text: (v: number) => `${v.toFixed(1)} s`,
  },
  {
    id: "inp",
    name: "Responsiveness",
    term: "(INP)",
    good: THRESHOLDS.inp.warnMs,
    goodText: `${THRESHOLDS.inp.warnMs} ms`,
    text: (v: number) => `${Math.round(v)} ms`,
  },
  {
    id: "cls",
    name: "Layout shift",
    term: "(CLS)",
    good: THRESHOLDS.cls.warn,
    goodText: `${THRESHOLDS.cls.warn}`,
    text: (v: number) => v.toFixed(2),
  },
] as const;

const SPARK_W = 300;
const SPARK_H = 70;

/** A line through the points, broken at every gap; a lone point is a dot (a zero-length stroke with round caps). */
function linePath(points: readonly Point[], top: number): string {
  const x = (i: number) => (points.length < 2 ? SPARK_W / 2 : (i / (points.length - 1)) * SPARK_W);
  const y = (v: number) => SPARK_H - Math.min(v / top, 1) * SPARK_H;
  let d = "";
  let open = false;
  points.forEach((p, i) => {
    if (p.pending || p.value === null) {
      open = false;
      return;
    }
    d += `${open ? "L" : "M"}${x(i).toFixed(1)} ${y(p.value).toFixed(1)}`;
    open = true;
    const next = points[i + 1];
    if (next === undefined || next.pending || next.value === null) {
      if (d.endsWith(`M${x(i).toFixed(1)} ${y(p.value).toFixed(1)}`)) d += "h0.01";
    }
  });
  return d;
}

/** One vital as the Speed section draws it: the median of the days of each bucket, in the vital's unit. */
function vitalPoints(
  days: readonly VitalsDay[],
  metric: (typeof METRICS)[number],
  span: Span,
  resolution: "day" | "month",
  dueDay: Date,
): Point[] {
  const length = resolution === "month" ? 7 : 10;
  const perBucket = new Map<string, number[]>();
  for (const d of days) {
    const stored = metric.pick(d);
    if (stored === null) continue;
    const key = d.day.slice(0, length);
    perBucket.set(key, [...(perBucket.get(key) ?? []), metric.convert(stored)]);
  }
  const values = new Map([...perBucket].map(([key, list]) => [key, median(list) ?? 0]));
  return buildPoints(span, resolution, values, new Set(), undefined, dueDay);
}

function speedCard(
  store: ReportingStore,
  site: string,
  range: ResolvedRange,
  now: Date,
  window: Window,
): Section {
  const heading = html`<h2>Speed <span class="hl-unit">measured in visitors' browsers, 75th percentile per day</span></h2>`;
  const days = window.due === 0 ? [] : store.vitalsDays(site, window.from, window.to);
  const runNotes = store.runSummary("browser_vitals").lastSuccess?.unavailable ?? null;
  const metrics = VITALS.map((v) => ({ v, metric: METRICS.find((m) => m.id === v.id) }));
  const refused = (id: string) => {
    const label = METRICS.find((m) => m.id === id)?.runLabel;
    return label !== undefined && metricRefused(runNotes, site, label);
  };
  const hasValue = metrics.some(
    ({ metric }) => metric !== undefined && days.some((d) => metric.pick(d) !== null),
  );
  if (!hasValue) {
    const note =
      window.due === 0
        ? NOT_DUE_NOTE
        : datasetUnavailable(store, "browser_vitals", site, true) ||
            metrics.every(({ v }) => refused(v.id))
          ? UNAVAILABLE_NOTE
          : store.hasBreakdown(site, "browser_vitals")
            ? NO_DATA_NOTE
            : NO_VITALS_NOTE;
    return { estimate: false, markup: card("speed", "hl-flow", html`${heading}${empty(note)}`) };
  }
  const resolution = range.resolution === "month" ? "month" : "day";
  const span = {
    start: floorDay(range.start),
    end: new Date(Math.max(range.end.getTime(), floorDay(range.start).getTime())),
  };
  const earlierWindow =
    range.previous === null
      ? null
      : dayWindow({ ...range, ...range.previous, previous: null }, now);
  const earlierDays =
    earlierWindow === null || earlierWindow.due === 0
      ? []
      : store.vitalsDays(site, earlierWindow.from, earlierWindow.to);
  const middle = (
    list: typeof days,
    pick: (d: (typeof days)[number]) => number | null,
    convert: (n: number) => number,
  ) => {
    const values: number[] = [];
    for (const d of list) {
      const stored = pick(d);
      if (stored !== null) values.push(convert(stored));
    }
    return median(values);
  };
  const dueDay = dueEnd(now, "day");
  const blocks = metrics.map(({ v, metric }) => {
    const title = html`<span class="hl-bold">${v.name} <span class="hl-unit">${v.term}</span></span>`;
    if (metric === undefined || !days.some((d) => metric.pick(d) !== null)) {
      return html`<div class="hl-vital">${title}<span class="hl-muted">${refused(v.id) ? UNAVAILABLE_NOTE : NO_DATA_NOTE}</span></div>
`;
    }
    const points = vitalPoints(days, metric, span, resolution, dueDay);
    const now_ = middle(days, metric.pick, metric.convert);
    const before = earlierWindow === null ? null : middle(earlierDays, metric.pick, metric.convert);
    const top = Math.max(v.good * 1.6, Math.max(0, ...points.map((p) => p.value ?? 0)) * 1.1);
    const limitY = (SPARK_H - (v.good / top) * SPARK_H).toFixed(1);
    return html`<div class="hl-vital">
${title}
<span class="hl-figure"><span class="hl-value">${now_ === null ? "" : v.text(now_)}</span>${range.previous === null || now_ === null ? null : renderChange(changeValue(now_, before), { fallIsBetter: true })}</span>
<svg class="hl-spark" viewBox="0 0 ${SPARK_W} ${SPARK_H}" preserveAspectRatio="none" aria-hidden="true"><path class="hl-limit" d="M0 ${limitY}H${SPARK_W}"/><path class="hl-line" d="${linePath(points, top)}"/></svg>
<span class="hl-muted hl-small">Dashed: where Good ends, ${v.goodText}</span>
</div>
`;
  });
  return {
    estimate: false,
    markup: card(
      "speed",
      "hl-flow",
      html`${heading}<div class="hl-vitals">
${blocks}</div>
`,
    ),
  };
}

const ACTIONS: Readonly<Record<string, string>> = {
  block: "Blocked",
  challenge: "Challenged",
  managed_challenge: "Challenged",
  js_challenge: "Challenged",
  jschallenge: "Challenged",
  legacy_captcha: "Challenged",
};

function blockedCard(store: ReportingStore, site: string, window: Window): Section {
  const heading = html`<h2>Blocked or challenged <span class="hl-unit">requests</span></h2>`;
  const found = store.securityRuleSeries(site, window.from, window.to, 10);
  if (found.buckets.length === 0) {
    return {
      estimate: false,
      markup: card(
        "blocked",
        "hl-list",
        html`${heading}${empty(emptyNote(store, "security_rules", site, window.due))}`,
      ),
    };
  }
  const estimate = found.buckets.some((b) => b.sampled);
  const partial = found.buckets.reduce((n, b) => n + b.days, 0) < window.due;
  const totals = store.securityActionTotals(site, window.from, window.to).slice(0, HEALTH_ROWS);
  const body =
    totals.length === 0
      ? empty(NO_BLOCKED_ROWS_NOTE)
      : html`<ul class="hl-rows">
${totals.map(
  (
    t,
  ) => html`<li class="hl-row"><span class="hl-trunc">${t.rule === "" ? "(no description)" : t.rule}</span><span class="hl-num">${formatValueHtml(t.requests, estimate, partial)}</span></li>
`,
)}</ul>
`;
  return { estimate, markup: card("blocked", "hl-list", html`${heading}${body}`) };
}

function agentsCard(store: ReportingStore, site: string, window: Window): Section {
  const heading = html`<h2>Who is asking <span class="hl-unit">most frequent user agents</span></h2>`;
  const result = store.breakdown(site, window.from, window.to, {
    edge: "user_agent",
    browser: null,
    rank: "edge",
    limit: HEALTH_ROWS,
  });
  const days = result.edge.complete;
  if (days === 0) {
    return {
      estimate: false,
      markup: card(
        null,
        "hl-list",
        html`${heading}${empty(emptyNote(store, "daily_user_agents", site, window.due))}`,
      ),
    };
  }
  const partial = days < window.due;
  const estimate = result.edge.sampled;
  const body =
    result.rows.length === 0
      ? empty(NO_AGENTS_NOTE)
      : html`<ul class="hl-rows">
${result.rows.slice(0, HEALTH_ROWS).map((r) => row(r.value === "" ? NO_AGENT_NAME : r.value, formatValueHtml(r.edge ?? 0, estimate, partial), true))}</ul>
`;
  return { estimate, markup: card(null, "hl-list", html`${heading}${body}`) };
}

function servedCard(store: ReportingStore, range: ResolvedRange, now: Date, site: string): Section {
  const heading = html`<h2>Data served</h2>`;
  const limit = new Date(Math.min(range.end.getTime(), dueEnd(now, "hour").getTime()));
  const bytesOf = (from: Date, to: Date): number | null => {
    if (to.getTime() <= from.getTime()) return null;
    const rows = store.cacheSeries(site, from, to, 7);
    return rows.length === 0 ? null : rows.reduce((n, r) => n + r.bytes, 0);
  };
  const current = bytesOf(range.start, limit);
  if (current === null) {
    return {
      estimate: false,
      markup: card(
        "served",
        "hl-flow hl-tight",
        html`${heading}${empty(limit.getTime() <= range.start.getTime() ? NOT_DUE_NOTE : NO_DATA_NOTE)}`,
      ),
    };
  }
  const before = range.previous === null ? null : bytesOf(range.previous.start, range.previous.end);
  const parts = [...(before === null ? [] : [`vs ${formatBytes(before)}`])];
  return {
    estimate: false,
    markup: card(
      "served",
      "hl-flow hl-tight",
      html`${heading}
<span class="hl-figure"><span class="hl-value">${formatBytes(current)}</span>${range.previous === null ? null : renderChange(changeValue(current, before))}</span>
${parts.length === 0 ? null : html`<span class="hl-muted">${parts.join(" · ")}</span>\n`}`,
    ),
  };
}

/** R245: each figure column's head in words, and below 700 px as the status class the Health legend names. */
const WATCHED_HEADS: readonly (readonly [string, string])[] = [
  ["Successful", "OK"],
  ["Redirected", "Moved"],
  ["Failed", "Failed"],
  ["Server errors", "Errors"],
];

/** The watched paths the card lists: the configured ones, then those no longer watched, that hold figures. */
function watchedLines(
  own: readonly { readonly label: string; readonly path: string }[],
  removed: readonly string[],
  byPattern: ReadonlyMap<string, unknown>,
): { readonly label: string; readonly pattern: string; readonly removed: boolean }[] {
  const seen = new Set<string>();
  return [
    ...own
      .filter((w) => !seen.has(w.path) && seen.add(w.path))
      .map((w) => ({ label: w.label, pattern: w.path, removed: false })),
    ...removed.map((p) => ({ label: p, pattern: p, removed: true })),
  ].filter((l) => byPattern.has(l.pattern));
}

function watchedCard(
  store: ReportingStore,
  site: string,
  window: Window,
  configured: readonly WatchedConfig[],
): Section {
  const heading = html`<h2>Watched paths <span class="hl-unit">requests</span></h2>`;
  const own = configured
    .filter((w) => w.site === site)
    .map((w) => ({ ...w, path: truncate(w.path) }));
  const stored = store.watchedTotals(site, window.from, window.to);
  const known = new Set(own.map((w) => w.path));
  const removed = store.watchedPatterns(site).filter((p) => !known.has(p));
  if (own.length === 0 && removed.length === 0) {
    return {
      estimate: false,
      markup: card("watched", "hl-list", html`${heading}${empty(NO_WATCHED_NOTE)}`),
    };
  }
  if (stored.length === 0) {
    return {
      estimate: false,
      markup: card(
        "watched",
        "hl-list",
        html`${heading}${empty(emptyNote(store, WATCHED_DATASET, site, window.due))}`,
      ),
    };
  }
  const byPattern = new Map(stored.map((t) => [t.pattern, t]));
  const lines = watchedLines(own, removed, byPattern).map((l) => ({
    // The path as configured, never its label: the reader knows the address, not the name.
    head: l.removed
      ? html`${l.pattern} <span class="hl-unit">${NO_LONGER_WATCHED}</span>`
      : html`${l.pattern}`,
    pattern: l.pattern,
  }));
  const body = lines.map((l) => {
    const t = byPattern.get(l.pattern);
    return html`<li class="hl-row hl-wrow"><span class="hl-trunc" title="${l.pattern}">${l.head}</span><span class="hl-num">${formatNumber(t?.s2xx ?? 0)}</span><span class="hl-num">${formatNumber(t?.s3xx ?? 0)}</span><span class="hl-num">${formatNumber(t?.s4xx ?? 0)}</span><span class="hl-num">${formatNumber(t?.s5xx ?? 0)}</span></li>
`;
  });
  return {
    estimate: false,
    markup: card(
      "watched",
      "hl-list",
      html`${heading}<ul class="hl-rows">
<li class="hl-row hl-wrow hl-cap"><span>Path</span>${WATCHED_HEADS.map(([long, short]) => html`<span><span class="hl-long">${long}</span><span class="hl-short" aria-hidden="true">${short}</span></span>`)}</li>
${body}</ul>
`,
    ),
  };
}

/**
 * R166, R167: the cards, then the sections in one fixed order, most telling first: the answers, the
 * two path lists side by side at one height, speed, the watched paths, what was blocked, who asks,
 * and the data served. Every other section spans the row, so no layout leaves a hole.
 */
export function renderHealthTab(
  store: ReportingStore,
  site: string,
  range: ResolvedRange,
  now: Date,
  figures: RangeFigures,
  checks: readonly Check[],
  watchedPaths: readonly WatchedConfig[],
): { readonly markup: SafeHtml; readonly estimate: boolean } {
  const window = dayWindow(range, now);
  const cards = healthCards(store, site, range, now, figures, checks);
  const answers = answersPerDay(store, site, range, now, window);
  const notFound = pathCard(store, site, window, {
    title: "Paths not found",
    name: "path_404",
    dataset: "daily_paths_404",
    empty: NO_404_ROWS_NOTE,
  });
  const failing = pathCard(store, site, window, {
    title: "Paths with server errors",
    name: "path_5xx",
    dataset: "daily_paths_5xx",
    empty: NO_5XX_ROWS_NOTE,
  });
  const speed = speedCard(store, site, range, now, window);
  const blocked = blockedCard(store, site, window);
  const agents = agentsCard(store, site, window);
  const served = servedCard(store, range, now, site);
  const watched = watchedCard(store, site, window, watchedPaths);
  const parts = [answers, notFound, failing, speed, blocked, agents, served, watched];
  return {
    estimate: parts.some((p) => p.estimate),
    markup: html`<div class="hl">
${renderHeading(cards, range)}<div class="hl-checks">
${cards.map(renderCard)}</div>${answers.markup}<div class="hl-pair">
${notFound.markup}${failing.markup}</div>
${speed.markup}${watched.markup}${blocked.markup}${agents.markup}${served.markup}</div>`,
  };
}

const UNITS: Readonly<Record<string, string>> = { "": "score", "%": "pct", s: "s", ms: "ms" };

/**
 * R173: the Health tab as the CSV writes it, from the same checks and reads as the cards and sections:
 * the checks, the answers per day, the two path lists, the speed of each day, the blocked rules, the
 * user agents, the data served and the watched paths.
 */
export function healthBlocks(
  store: ReportingStore,
  site: string,
  range: ResolvedRange,
  now: Date,
  figures: RangeFigures,
  checks: readonly Check[],
  watchedPaths: readonly WatchedConfig[],
): CsvBlock[] {
  const window = dayWindow(range, now);
  const cards = healthCards(store, site, range, now, figures, checks);
  const resolution = range.resolution === "month" ? "month" : "day";
  const status = store.statusSeries(site, window.from, window.to, resolution === "month" ? 7 : 10);
  const points = status.length === 0 ? null : statusPoints(status, range, now);
  const paths = (title: string, name: string) => {
    const result = store.breakdown(site, window.from, window.to, {
      edge: name,
      browser: null,
      rank: "edge",
      limit: HEALTH_ROWS,
    });
    return {
      title,
      header: ["path", "requests"],
      rows: result.rows.slice(0, HEALTH_ROWS).map((r) => [r.value, r.edge]),
    };
  };
  const vitals = window.due === 0 ? [] : store.vitalsDays(site, window.from, window.to);
  const agents = store.breakdown(site, window.from, window.to, {
    edge: "user_agent",
    browser: null,
    rank: "edge",
    limit: HEALTH_ROWS,
  });
  const limit = new Date(Math.min(range.end.getTime(), dueEnd(now, "hour").getTime()));
  const bytesOf = (from: Date, to: Date): number | null => {
    if (to.getTime() <= from.getTime()) return null;
    const rows = store.cacheSeries(site, from, to, 7);
    return rows.length === 0 ? null : rows.reduce((n, r) => n + r.bytes, 0);
  };
  const own = watchedPaths
    .filter((w) => w.site === site)
    .map((w) => ({ ...w, path: truncate(w.path) }));
  const stored = store.watchedTotals(site, window.from, window.to);
  const known = new Set(own.map((w) => w.path));
  const removed = store.watchedPatterns(site).filter((p) => !known.has(p));
  const byPattern = new Map(stored.map((t) => [t.pattern, t]));
  const vspan = {
    start: floorDay(range.start),
    end: new Date(Math.max(range.end.getTime(), floorDay(range.start).getTime())),
  };
  const dueDay = dueEnd(now, "day");
  const series = (id: string): Point[] => {
    const m = METRICS.find((x) => x.id === id);
    return m === undefined || !vitals.some((d) => m.pick(d) !== null)
      ? []
      : vitalPoints(vitals, m, vspan, resolution, dueDay);
  };
  const [lcp, inp, cls] = [series("lcp"), series("inp"), series("cls")];
  const speed = [lcp, inp, cls].reduce((a, b) => (b.length > a.length ? b : a), [] as Point[]);
  return [
    {
      title: "Answers per day",
      header: ["bucket", ...STATUS_CLASSES.map((c) => `requests_${c}`)],
      rows:
        points === null
          ? []
          : (points["2xx"] ?? []).map((p, i) => [
              p.key,
              ...STATUS_CLASSES.map((c) =>
                points[c][i]?.pending ? null : (points[c][i]?.value ?? null),
              ),
            ]),
    },
    paths("Paths not found", "path_404"),
    paths("Paths with server errors", "path_5xx"),
    {
      title: "Speed",
      header: [resolution, "loading_speed_s", "responsiveness_ms", "layout_shift"],
      rows: speed.map((p, i) => [
        p.key,
        round(lcp[i]?.value ?? null, 3),
        round(inp[i]?.value ?? null, 1),
        round(cls[i]?.value ?? null, 3),
      ]),
    },
    {
      title: "Blocked or challenged",
      header: ["rule", "action", "requests"],
      rows: store
        .securityActionTotals(site, window.from, window.to)
        .slice(0, HEALTH_ROWS)
        .map((t) => [
          t.rule === "" ? "(no description)" : t.rule,
          ACTIONS[t.action] ?? t.action,
          t.requests,
        ]),
    },
    {
      title: "Who is asking",
      header: ["user_agent", "requests"],
      rows: agents.rows
        .slice(0, HEALTH_ROWS)
        .map((r) => [r.value === "" ? NO_AGENT_NAME : r.value, r.edge ?? 0]),
    },
    {
      title: "Data served",
      header: ["bytes", "earlier_bytes"],
      rows: (() => {
        const current = bytesOf(range.start, limit);
        if (current === null) return [];
        const before =
          range.previous === null ? null : bytesOf(range.previous.start, range.previous.end);
        return [[current, before]];
      })(),
    },
    {
      title: "Watched paths",
      header: ["path", "successful", "redirected", "failed", "server_errors"],
      rows: watchedLines(own, removed, byPattern).map((l) => {
        const t = byPattern.get(l.pattern);
        return [
          l.removed ? `${l.label} ${NO_LONGER_WATCHED}` : l.label,
          t?.s2xx ?? 0,
          t?.s3xx ?? 0,
          t?.s4xx ?? 0,
          t?.s5xx ?? 0,
        ];
      }),
    },
    {
      title: "Checks",
      header: ["check", "state", "value", "unit"],
      rows: cards.map((c) => {
        // The figure of the card as it reads; a card with no single number leaves it empty.
        const m = /^(-?\d+(?:\.\d+)?)( ?%| s| ms)?$/.exec(c.value);
        const unit = m === null ? null : (UNITS[(m[2] ?? "").trim()] ?? null);
        return [
          `${c.name}${c.term === "" ? "" : ` ${c.term}`}`,
          c.word,
          m === null ? null : Number(m[1]),
          unit,
        ];
      }),
    },
  ];
}
