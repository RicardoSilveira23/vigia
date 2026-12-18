// The Health tab: the checks that are not Good as cards, worst first, the Good ones as one list with
// a bar per day, then the sections in a fixed order (R280, R282), from the rating the overview and
// the status line read too (R58, R67). Only reads.
import { truncate } from "../collection/daily-rules";
import { WATCHED_DATASET } from "../collection/watched";
import { floorDay } from "../collection/window";
import { describeAgent } from "./agents";
import { dayWindow, NO_DATA_NOTE } from "./breakdowns";
import { card, rowFigure } from "./card";
import { renderChange } from "./change-mark";
import { renderChart, renderTable, STATUS_CLASSES } from "./chart";
import {
  type Check,
  type CheckId,
  notMeasuredReason,
  type RangeFigures,
  type Rating,
  rateChecks,
  rateDay,
  THRESHOLDS,
} from "./checks";
import { type CsvBlock, round } from "./csv";
import { formatDayShort, timeAs } from "./dates";
import { dueEnd } from "./due";
import { emptyNote, NOT_DUE_NOTE, type Section, statusPoints } from "./errors";
import { html, type SafeHtml } from "./escape";
import { roundBase } from "./explain";
import { CHEVRON } from "./pages-list";
import { type ResolvedRange, type Span, stateRange } from "./range";
import { type ReportingStore, type VitalsDay, WHOLE_LIST_FROM } from "./read-store";
import { limitScale } from "./scale";
import {
  buildPoints,
  changeValue,
  formatNumber,
  formatPointWith,
  NOT_LISTED,
  type Point,
} from "./series";
import { type ShareLimit, shareOfDay, sharePercent, shareScale, worstDay } from "./share";
import { percentages } from "./shares";
import { formatBytes, METRICS, median } from "./speed";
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
  return `${words}, ${before > now ? "down" : "up"} from ${formatNumber(before)}`;
}

/** The rating a figure of the check would get: the check's own rater, fed the figure alone. */
function stateAt(id: CheckId, value: number): Rating {
  const per = 1_000_000;
  const empty: RangeFigures = {
    status: null,
    blocked: null,
    speed: null,
    cache: null,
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

/**
 * R280: the cards of the checks that are not Good, Bad before Warning (a check that is not measured
 * after them), and the Good ones for the list; each group keeps the order of the board.
 */
export function splitCards(cards: readonly HealthCard[]): {
  readonly attention: readonly HealthCard[];
  readonly good: readonly HealthCard[];
} {
  const rank: Readonly<Record<Rating, number>> = { bad: 0, warn: 1, none: 2, good: 3 };
  const attention = cards
    .filter((c) => c.rating !== "good")
    .map((card, at) => ({ card, at }))
    .sort((a, b) => rank[a.card.rating] - rank[b.card.rating] || a.at - b.at)
    .map((e) => e.card);
  return { attention, good: cards.filter((c) => c.rating === "good") };
}

/** The days of the range that are due, oldest first (`YYYY-MM-DD`). */
function dueDays(window: Window): string[] {
  const start = Date.parse(`${window.from}T00:00:00Z`);
  return Array.from({ length: window.due }, (_, i) =>
    new Date(start + i * 86_400_000).toISOString().slice(0, 10),
  );
}

/** The browser-measured check of each vital card. */
const VITAL_OF: Readonly<Partial<Record<CheckId, string>>> = {
  speed: "lcp",
  responsiveness: "inp",
  visualStability: "cls",
};

/**
 * R282: the state of each due day of the checks that have figures per day (not found, server
 * errors and the three browser-measured ones), by the check's limits; null for a day without data.
 */
export function dayStates(
  store: ReportingStore,
  site: string,
  window: Window,
): ReadonlyMap<CheckId, readonly (State | null)[]> {
  const found = new Map<CheckId, readonly (State | null)[]>();
  if (window.due === 0) return found;
  const days = dueDays(window);
  const totals = new Map(
    store.checkFigures(site, window.from, window.to).days.map((d) => [d.day, d]),
  );
  found.set(
    "errors",
    days.map((day) => {
      const d = totals.get(day);
      return d === undefined
        ? null
        : rateDay("errors", { requests: d.requests, count: d.serverErrors });
    }),
  );
  const missing = new Map(
    store.valueDays(site, "status", "404", window.from, window.to).map((d) => [d.day, d.n ?? 0]),
  );
  found.set(
    "notFound",
    days.map((day) => {
      const d = totals.get(day);
      const n = missing.get(day);
      return d === undefined || n === undefined
        ? null
        : rateDay("notFound", { requests: d.requests, count: n });
    }),
  );
  const vitals = new Map(store.vitalsDays(site, window.from, window.to).map((d) => [d.day, d]));
  for (const [id, metricId] of Object.entries(VITAL_OF) as [CheckId, string][]) {
    const metric = METRICS.find((m) => m.id === metricId);
    if (metric === undefined) continue;
    found.set(
      id,
      days.map((day) => {
        const d = vitals.get(day);
        const stored = d === undefined ? null : metric.pick(d);
        return stored === null ? null : rateDay(id, { value: metric.convert(stored) });
      }),
    );
  }
  return found;
}

/** R282: one bar per day, short for Good, taller for Warning, tallest for Bad, none for a day without data. */
const BAR_W = 4;
const BAR_H = 20;
const BAR_HEIGHT: Readonly<Record<State, number>> = { good: 6, warn: 13, bad: BAR_H };

function renderDayBars(states: readonly (State | null)[]): SafeHtml {
  const paths = (["good", "warn", "bad"] as const).flatMap((state) => {
    const d = states
      .map((s, i) =>
        s === state
          ? `M${i * BAR_W} ${BAR_H - BAR_HEIGHT[state]}h${BAR_W - 1}v${BAR_HEIGHT[state]}h-${BAR_W - 1}z`
          : "",
      )
      .join("");
    return d === "" ? [] : [html`<path class="hl-bar-${state}" d="${d}"/>`];
  });
  const n = (state: State) => states.filter((s) => s === state).length;
  const label = `${count(states.length, "day")}: ${n("good")} good, ${n("warn")} warning, ${n("bad")} bad`;
  return html`<svg class="hl-days" role="img" aria-label="${label}" viewBox="0 0 ${Math.max(states.length, 1) * BAR_W - 1} ${BAR_H}" preserveAspectRatio="none">${paths}</svg>`;
}

/** R280: the Good checks as one list titled with their count: state, name, bars per day where there are figures, value. */
function renderGoodList(
  cards: readonly HealthCard[],
  days: ReadonlyMap<CheckId, readonly (State | null)[]>,
): SafeHtml | null {
  if (cards.length === 0) return null;
  const rows = cards.map((c) => {
    const states = days.get(c.id);
    return html`<li id="check-${c.id}" class="hl-grow">
<span class="hl-state hl-s-good">${renderStateMark("good", c.word, false)}</span>
<span class="hl-name">${c.name}${c.term === "" ? null : html` <span class="unit">${c.term}</span>`}</span>
${states === undefined || states.every((s) => s === null) ? null : renderDayBars(states)}<span class="hl-value">${c.value}</span>
</li>
`;
  });
  return card({
    id: "checks-good",
    cls: "hl-good",
    title: `${formatNumber(cards.length)} good`,
    body: html`<ul class="hl-goodlist">
${rows}</ul>
`,
    endsWithRows: true,
  });
}

function renderCard(card: HealthCard, chart: SafeHtml | null = null): SafeHtml {
  // R166: a card is not a link: everything about the check is already on this page.
  return html`<div id="check-${card.id}" class="card hl-check hl-${card.rating}">
<span class="hl-state hl-s-${card.rating}">${renderState(card.rating, card.word)}</span>
<span class="hl-name">${card.name}${card.term === "" ? null : html` <span class="unit">${card.term}</span>`}</span>
<span class="hl-value">${card.value}</span>
<span class="hl-muted check-note">${card.note}</span>
${chart}</div>
`;
}

/**
 * R280: the counts by state, worst first, the mark on the worst: "2 bad · 2 warnings · 4 good". No
 * dates: the range is stated above the page.
 */
export function renderHeading(cards: readonly HealthCard[]): SafeHtml {
  const inState = (state: Rating) => cards.filter((c) => c.rating === state).length;
  const [bad, warn, good, none] = [
    inState("bad"),
    inState("warn"),
    inState("good"),
    inState("none"),
  ];
  const worst: State | null = bad > 0 ? "bad" : warn > 0 ? "warn" : null;
  const parts = [
    bad > 0 ? `${formatNumber(bad)} bad` : null,
    warn > 0 ? count(warn, "warning") : null,
    good > 0 ? `${formatNumber(good)} good` : null,
    none > 0 ? `${formatNumber(none)} not measured` : null,
  ].filter((p) => p !== null);
  const [first, ...rest] = parts;
  const markText = worst === null ? null : first;
  const others = worst === null ? parts : rest;
  return html`<div class="hl-title">
<h1>Health</h1>
${worst === null ? null : html`<span class="hl-state hl-s-${worst}">${renderStateMark(worst, markText ?? "")}</span>\n`}<span class="hl-muted">${others.join(" · ")}</span>
</div>
`;
}

// ---------------------------------------------------------------------------------------------
// The sections (R167)

type Window = { from: string; to: string; due: number };

function empty(note: string): SafeHtml {
  return html`<p class="note">${note}</p>
`;
}

/** "1 server error", "2 server errors". */
function count(n: number, noun: string): string {
  return `${formatNumber(n)} ${noun}${n === 1 ? "" : "s"}`;
}

/** The checks drawn as a share of requests per day, with the limits each is rated by. */
const SHARE_CHECKS = {
  notFound: {
    title: "Pages not found",
    warn: THRESHOLDS.notFound.warnShare,
    bad: THRESHOLDS.notFound.badShare,
  },
  errors: {
    title: "Server errors",
    warn: THRESHOLDS.serverErrors.warnShare,
    bad: THRESHOLDS.serverErrors.badShare,
  },
} as const;

/** The requests and the count of one check on each stored day of the window, oldest first. */
function shareDays(
  store: ReportingStore,
  site: string,
  window: Window,
  id: keyof typeof SHARE_CHECKS,
): { readonly day: string; readonly requests: number; readonly count: number }[] {
  const days = store.checkFigures(site, window.from, window.to).days;
  const missing =
    id === "notFound"
      ? new Map(
          store
            .valueDays(site, "status", "404", window.from, window.to)
            .map((d) => [d.day, d.n ?? 0]),
        )
      : null;
  return days.map((d) => ({
    day: d.day,
    requests: d.requests,
    count: missing === null ? d.serverErrors : (missing.get(d.day) ?? 0),
  }));
}

/** A day's share as text, with the estimate mark of a sampled day. */
const shareText = (p: Point): string => formatPointWith(p, (v) => `${sharePercent(v)}%`);

/** R283: the legend under a chart: each limit that is drawn, in its line's style, with its value. */
function limitLegend(limits: readonly ShareLimit[]): SafeHtml | null {
  if (limits.length === 0) return null;
  return html`<ul class="legend">
${limits.map((l) => html`<li><span class="dot k-lim-${l.name === "Bad" ? "bad" : "warn"}"></span>${l.name} from ${sharePercent(l.value)}%</li>\n`)}</ul>
`;
}

/**
 * R283: the share of requests per day of a check as one chart, the worst day stated above it, the Warning
 * and Bad limits drawn when they are within the scale and named in a legend under it.
 */
function shareChart(
  store: ReportingStore,
  site: string,
  range: ResolvedRange,
  now: Date,
  window: Window,
  id: keyof typeof SHARE_CHECKS,
  rating: Rating,
): SafeHtml {
  const check = SHARE_CHECKS[id];
  const stored = shareDays(store, site, window, id);
  if (stored.length === 0) return empty(emptyNote(store, "daily_statuses", site, window.due));
  const span = {
    start: floorDay(range.start),
    end: new Date(Math.max(range.drawn.end.getTime(), floorDay(range.start).getTime())),
  };
  const values = new Map(
    stored.flatMap((d) => {
      const share = shareOfDay(d);
      return share === null ? [] : [[d.day, share] as const];
    }),
  );
  const hours = new Map(stored.map((d) => [d.day, 24]));
  // R41: a day built from sampled rows is an estimate.
  const sampled = new Set(
    store
      .statusSeries(site, window.from, window.to, 10)
      .filter((r) => r.sampled)
      .map((r) => r.key),
  );
  const points = buildPoints(span, "day", values, sampled, hours, dueEnd(now, "day")).map((p) => ({
    ...p,
    tick: formatDayShort(p.key),
  }));
  const label = new Map(points.map((p) => [p.key, p.label]));
  const dayState = new Map(stored.map((d) => [d.day, rateDay(id, d)]));
  const worst = worstDay(
    stored.map((d) => ({ ...d, key: d.day, label: label.get(d.day) ?? d.day })),
  );
  const scale = shareScale(values.values(), [
    { name: "Warning", value: check.warn },
    { name: "Bad", value: check.bad },
  ]);
  const lead =
    worst === null
      ? html`No day in this range had requests`
      : html`Worst day: <strong>${timeAs(worst.day.key, worst.day.label)}</strong>, ${sampled.has(worst.day.key) ? "~" : ""}${sharePercent(worst.share)}% of ${count(worst.day.requests, "request")}`;
  const chart = renderChart({
    title: `${check.title} as a share of requests, ${site}, per day`,
    description: `Bar chart of the share of requests that were ${id === "errors" ? "server errors" : "not found"} for ${site}, one bar per day. The same figures follow as a table.`,
    points,
    axis: (v) => `${v}%`,
    zero: "0%",
    axisMax: scale.top,
    limits: scale.limits.map((l) => ({
      value: l.value,
      cls: l.name === "Bad" ? "limit-bad" : "limit-warn",
    })),
    // R283: each bar takes the colour of its own day, rated as the day strip rates it, never of the
    // kind of error; all are muted when the check is not measured.
    toneOf: (p) => `tone-${rating === "none" ? "none" : (dayState.get(p.key) ?? "none")}`,
    stretch: true,
    format: shareText,
  });
  return html`<p class="hl-worst">${lead}</p>
${chart}
${limitLegend(scale.limits)}<div class="visually-hidden">
${renderTable({ caption: `${check.title} as a share of requests per day`, period: periodHead("day"), measure: "Share of requests", points, format: shareText })}
</div>
`;
}

const row = (head: SafeHtml | string, figure: SafeHtml, mono = false): SafeHtml =>
  html`<li class="hl-row"><span class="hl-trunc${mono ? " hl-mono" : ""}"${mono && typeof head === "string" ? html` title="${head}"` : null}>${head}</span>${figure}</li>
`;

/** R283: a card of one check: its share chart, then the list of its paths under it. */
function pathCard(
  store: ReportingStore,
  site: string,
  window: Window,
  list: {
    title: string;
    head: string;
    name: string;
    dataset: string;
    empty: string;
    chart: SafeHtml;
  },
): Section {
  const result = store.breakdown(site, window.from, window.to, {
    edge: list.name,
    browser: null,
    rank: "edge",
    limit: HEALTH_ROWS,
  });
  const days = result.edge.complete;
  const unit = "share of requests per day";
  if (days === 0) {
    return {
      estimate: false,
      markup: card({
        cls: "hl-chart",
        title: list.title,
        unit,
        body: html`${list.chart}${empty(emptyNote(store, list.dataset, site, window.due))}`,
      }),
    };
  }
  const partial = days < window.due;
  const estimate = result.edge.sampled;
  const body =
    result.rows.length === 0
      ? empty(list.empty)
      : html`<ul class="hl-rows">
<li class="hl-row hl-cap col-head" aria-hidden="true"><span>${list.head}</span><span>Requests</span></li>
${result.rows.slice(0, HEALTH_ROWS).map((r) => row(r.value, rowFigure({ cls: "hl-num", label: "Requests", value: r.edge, estimate, partial, word: NOT_LISTED })))}</ul>
`;
  return {
    estimate,
    markup: card({
      cls: "hl-chart",
      title: list.title,
      unit,
      body: html`${list.chart}${body}`,
      endsWithRows: result.rows.length > 0,
    }),
  };
}

/** The label, unit, Good end and Bad limit of each vital. */
const VITALS = [
  {
    id: "lcp",
    name: "Loading speed",
    term: "(LCP)",
    good: THRESHOLDS.speed.warnSeconds,
    goodText: `${THRESHOLDS.speed.warnSeconds} s`,
    bad: THRESHOLDS.speed.badSeconds,
    badText: `${THRESHOLDS.speed.badSeconds} s`,
    text: (v: number) => `${v.toFixed(1)} s`,
  },
  {
    id: "inp",
    name: "Responsiveness",
    term: "(INP)",
    good: THRESHOLDS.inp.warnMs,
    goodText: `${THRESHOLDS.inp.warnMs} ms`,
    bad: THRESHOLDS.inp.badMs,
    badText: `${THRESHOLDS.inp.badMs} ms`,
    text: (v: number) => `${Math.round(v)} ms`,
  },
  {
    id: "cls",
    name: "Layout shift",
    term: "(CLS)",
    good: THRESHOLDS.cls.warn,
    goodText: `${THRESHOLDS.cls.warn}`,
    bad: THRESHOLDS.cls.bad,
    badText: `${THRESHOLDS.cls.bad}`,
    text: (v: number) => v.toFixed(2),
  },
] as const;

const SPARK_W = 300;
const SPARK_H = 70;
/** The gutter beside the plot: its width and the height of one label (R281). */
const GUTTER_W = 120;
const LABEL_H = 16;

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

/** R281: a vital's line per day with the Good range as a band and the Bad limit as a line, each named in a gutter beside the plot. */
function vitalChart(
  store: ReportingStore,
  site: string,
  range: ResolvedRange,
  window: Window,
  now: Date,
  id: CheckId,
): SafeHtml | null {
  const metricId = VITAL_OF[id];
  const v = VITALS.find((x) => x.id === metricId);
  const metric = METRICS.find((m) => m.id === metricId);
  if (v === undefined || metric === undefined || window.due === 0) return null;
  const days = store.vitalsDays(site, window.from, window.to);
  if (!days.some((d) => metric.pick(d) !== null)) return null;
  const resolution = range.resolution === "month" ? "month" : "day";
  const span = {
    start: floorDay(range.start),
    end: new Date(Math.max(range.drawn.end.getTime(), floorDay(range.start).getTime())),
  };
  const points = vitalPoints(days, metric, span, resolution, dueEnd(now, "day"));
  const scale = limitScale(
    points.map((p) => p.value),
    v.good,
    v.bad,
    SPARK_H,
    LABEL_H,
  );
  const y = (n: number) => n.toFixed(1);
  // R281: the line takes the colour of the zone it runs through: Good in the band, Bad above the
  // limit, Warning between. Each zone clips one copy of the line; the outer zones reach past the
  // plot so that the stroke is not cut at its edges.
  const path = linePath(points, scale.top);
  const zones = [
    { state: "bad", from: -SPARK_H, to: scale.badY },
    { state: "warn", from: scale.badY, to: scale.goodY },
    { state: "good", from: scale.goodY, to: 2 * SPARK_H },
  ].filter((z) => z.to > z.from);
  const line = zones.map(
    (z) =>
      html`<clipPath id="hl-zone-${id}-${z.state}"><rect x="0" y="${y(z.from)}" width="${SPARK_W}" height="${y(z.to - z.from)}"/></clipPath><path class="hl-line z-${z.state}" clip-path="url(#hl-zone-${id}-${z.state})" d="${path}"/>`,
  );
  return html`<div class="hl-plot">
<svg class="hl-spark" viewBox="0 0 ${SPARK_W} ${SPARK_H}" preserveAspectRatio="none" aria-hidden="true"><rect class="hl-band" x="0" y="${y(scale.goodY)}" width="${SPARK_W}" height="${y(SPARK_H - scale.goodY)}"/><path class="hl-good" d="M0 ${y(scale.goodY)}H${SPARK_W}"/><path class="hl-limit" d="M0 ${y(scale.badY)}H${SPARK_W}"/>${line}</svg>
<svg class="hl-gutter" viewBox="0 0 ${GUTTER_W} ${SPARK_H}"><text class="hl-lim" x="${GUTTER_W}" y="${y(scale.badLabelY)}" text-anchor="end" dominant-baseline="central">Bad above ${v.badText}</text><text class="hl-lim" x="${GUTTER_W}" y="${y(scale.goodLabelY)}" text-anchor="end" dominant-baseline="central">Good up to ${v.goodText}</text></svg>
</div>
`;
}

/**
 * R284: one section of the list under the charts. It is drawn as a card while its check is not Good and as a
 * folded row with one summary figure otherwise; who is asking and data served are always rows.
 */
interface Fold {
  readonly id: string;
  readonly title: string;
  readonly unit: string | null;
  readonly estimate: boolean;
  /** The one figure the folded row states. */
  readonly summary: SafeHtml | string;
  readonly body: SafeHtml;
  /** Whether the body ends in a list of rows that run to the card's edge. */
  readonly rows: boolean;
}

const NO_FIGURE = "no data";

/** A section that holds nothing to list: its note, and "no data" as its figure. */
const nothing = (id: string, title: string, unit: string | null, note: string): Fold => ({
  id,
  title,
  unit,
  estimate: false,
  summary: NO_FIGURE,
  body: empty(note),
  rows: false,
});

const foldCard = (f: Fold): SafeHtml =>
  card({ id: f.id, title: f.title, unit: f.unit, body: f.body, endsWithRows: f.rows });

/** R284: a row of the folded list: the name, its one figure and a chevron; a details, so it opens without script. */
const foldRow = (f: Fold): SafeHtml => html`<details id="${f.id}" class="hl-fold">
<summary class="hl-fold-head"><span class="hl-fold-name">${f.title}</span><span class="hl-fold-figure">${f.summary}</span>${CHEVRON}</summary>
<div class="hl-fold-body">
${f.body}</div>
</details>
`;

const ACTIONS: Readonly<Record<string, string>> = {
  block: "Blocked",
  challenge: "Challenged",
  managed_challenge: "Challenged",
  js_challenge: "Challenged",
  jschallenge: "Challenged",
  legacy_captcha: "Challenged",
};

function blockedCard(store: ReportingStore, site: string, window: Window): Fold {
  const title = "Blocked or challenged";
  const unit = "requests";
  const found = store.securityRuleSeries(site, window.from, window.to, 10);
  if (found.buckets.length === 0) {
    return nothing("blocked", title, unit, emptyNote(store, "security_rules", site, window.due));
  }
  const estimate = found.buckets.some((b) => b.sampled);
  const partial = found.buckets.reduce((n, b) => n + b.days, 0) < window.due;
  const all = store.securityActionTotals(site, window.from, window.to);
  const totals = all.slice(0, HEALTH_ROWS);
  const body =
    totals.length === 0
      ? empty(NO_BLOCKED_ROWS_NOTE)
      : html`<ul class="hl-rows">
${totals.map(
  (
    t,
  ) => html`<li class="hl-row"><span class="hl-trunc">${t.rule === "" ? "(no description)" : t.rule}</span>${rowFigure({ cls: "hl-num", label: "Requests", value: t.requests, estimate, partial })}</li>
`,
)}</ul>
`;
  const requests = all.reduce((n, t) => n + t.requests, 0);
  const rules = new Set(all.map((t) => t.rule)).size;
  return {
    id: "blocked",
    title,
    unit,
    estimate,
    summary:
      totals.length === 0
        ? NO_FIGURE
        : `${estimate ? "~" : ""}${count(requests, "request")} by ${count(rules, "rule")}`,
    body,
    rows: totals.length > 0,
  };
}

/** R285: people against crawlers as one bar, each share stated; the people take what is not a crawler. */
function peopleBar(people: number, crawlers: number): { bar: SafeHtml; text: string } {
  const [pctPeople = 0, pctCrawlers = 0] = percentages([people, crawlers]);
  const parts = [
    { label: "People", pct: pctPeople },
    { label: "Crawlers", pct: pctCrawlers },
  ];
  return {
    text: `${pctPeople}% people, ${pctCrawlers}% crawlers`,
    bar: html`<div class="hl-people">
<div class="share-bar" aria-hidden="true">${parts.flatMap((p, i) => (p.pct === 0 ? [] : [html`<div class="fg${String(p.pct)} sh${String(i + 1)}"></div>`]))}</div>
<ul class="share-legend">
${parts.map(
  (
    p,
    i,
  ) => html`<li><span class="sw sh${String(i + 1)}"></span>${p.label} <strong>${String(p.pct)}%</strong></li>
`,
)}</ul>
</div>
`,
  };
}

function agentsCard(store: ReportingStore, site: string, window: Window): Fold {
  const title = "Who is asking";
  const unit = "most frequent user agents";
  // The whole list, not its top: the shares of people and crawlers are of every request the store holds.
  const result = store.breakdown(site, window.from, window.to, {
    edge: "user_agent",
    browser: null,
    rank: "edge",
    limit: WHOLE_LIST_FROM,
  });
  const days = result.edge.complete;
  if (days === 0) {
    return nothing("agents", title, unit, emptyNote(store, "daily_user_agents", site, window.due));
  }
  const partial = days < window.due;
  const estimate = result.edge.sampled;
  if (result.rows.length === 0)
    return { ...nothing("agents", title, unit, NO_AGENTS_NOTE), estimate };
  const rows = result.rows.map((r) => ({
    agent: r.value,
    n: r.edge ?? 0,
    ...describeAgent(r.value),
  }));
  const crawlers = rows.reduce((n, r) => n + (r.crawler ? r.n : 0), 0);
  const total = rows.reduce((n, r) => n + r.n, 0) + Math.max(0, result.other?.edge ?? 0);
  const shares = peopleBar(total - crawlers, crawlers);
  const top = rows.slice(0, HEALTH_ROWS);
  const figure = (n: number) =>
    rowFigure({ cls: "hl-num", label: "Requests", value: n, estimate, partial });
  const named = top.map((r) =>
    row(
      r.agent === ""
        ? NO_AGENT_NAME
        : r.crawler
          ? html`${r.name} <span class="unit">crawler</span>`
          : r.name,
      figure(r.n),
      r.agent !== "" && r.name === r.agent,
    ),
  );
  // The whole string of each agent, wrapped, so nothing is cut off.
  const strings = top.map(
    (r) =>
      html`<li class="hl-row"><span class="hl-string">${r.agent === "" ? NO_AGENT_NAME : r.agent}</span>${figure(r.n)}</li>
`,
  );
  return {
    id: "agents",
    title,
    unit,
    estimate,
    summary: shares.text,
    body: html`${shares.bar}<ul class="hl-rows">
${named}</ul>
<details class="hl-raw">
<summary class="hl-raw-head"><span>Full user agents</span>${CHEVRON}</summary>
<ul class="hl-rows">
${strings}</ul>
</details>
`,
    rows: false,
  };
}

function servedCard(store: ReportingStore, range: ResolvedRange, now: Date, site: string): Fold {
  const title = "Data served";
  const limit = new Date(Math.min(range.end.getTime(), dueEnd(now, "hour").getTime()));
  const bytesOf = (from: Date, to: Date): number | null => {
    if (to.getTime() <= from.getTime()) return null;
    const rows = store.cacheSeries(site, from, to, 7);
    return rows.length === 0 ? null : rows.reduce((n, r) => n + r.bytes, 0);
  };
  const current = bytesOf(range.start, limit);
  if (current === null) {
    return nothing(
      "served",
      title,
      null,
      limit.getTime() <= range.start.getTime() ? NOT_DUE_NOTE : NO_DATA_NOTE,
    );
  }
  const before = range.previous === null ? null : bytesOf(range.previous.start, range.previous.end);
  const parts = [...(before === null ? [] : [`vs ${formatBytes(before)}`])];
  const change =
    range.previous === null ? null : renderChange(changeValue(current, before), { neutral: true });
  return {
    id: "served",
    title,
    unit: null,
    estimate: false,
    summary: html`${formatBytes(current)} ${change}`,
    body: html`<div class="hl-served">
<span class="hl-figure"><span class="hl-value">${formatBytes(current)}</span>${change}</span>
${
  parts.length === 0
    ? null
    : html`<span class="hl-muted">${parts.join(" · ")}</span>
`
}</div>
`,
    rows: false,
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
  fine: boolean,
): Fold {
  const title = "Watched paths";
  const unit = "requests";
  const own = configured
    .filter((w) => w.site === site)
    .map((w) => ({ ...w, path: truncate(w.path) }));
  const stored = store.watchedTotals(site, window.from, window.to);
  const known = new Set(own.map((w) => w.path));
  const removed = store.watchedPatterns(site).filter((p) => !known.has(p));
  if (own.length === 0 && removed.length === 0) {
    return nothing("watched", title, unit, NO_WATCHED_NOTE);
  }
  if (stored.length === 0) {
    return nothing("watched", title, unit, emptyNote(store, WATCHED_DATASET, site, window.due));
  }
  const byPattern = new Map(stored.map((t) => [t.pattern, t]));
  const lines = watchedLines(own, removed, byPattern).map((l) => ({
    // The path as configured, never its label: the reader knows the address, not the name.
    head: l.removed
      ? html`${l.pattern} <span class="unit">${NO_LONGER_WATCHED}</span>`
      : html`${l.pattern}`,
    pattern: l.pattern,
  }));
  const body = lines.map((l) => {
    const t = byPattern.get(l.pattern);
    return html`<li class="hl-row hl-wrow"><span class="hl-trunc" title="${l.pattern}">${l.head}</span>${[t?.s2xx, t?.s3xx, t?.s4xx, t?.s5xx].map((n, i) => rowFigure({ cls: "hl-num", value: n ?? 0, label: WATCHED_HEADS[i]?.[0] ?? "" }))}</li>
`;
  });
  return {
    id: "watched",
    title,
    unit,
    estimate: false,
    summary: `${count(lines.length, "path")}${fine ? ", all fine" : ""}`,
    rows: true,
    body: html`<ul class="hl-rows">
<li class="hl-row hl-wrow hl-cap col-head" aria-hidden="true"><span>Path</span>${WATCHED_HEADS.map(([long, short]) => html`<span><span class="hl-long">${long}</span><span class="hl-short" aria-hidden="true">${short}</span></span>`)}</li>
${body}</ul>
`,
  };
}

/**
 * R280: the cards, the Good list, then the sections in one fixed order, most telling first: the answers, the
 * two path lists side by side at one height, the watched paths, what was blocked, who asks,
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
  asked?: CheckId,
): { readonly markup: SafeHtml; readonly estimate: boolean } {
  const window = dayWindow(range, now);
  // R349: the cards state the last 30 whole days, whatever range the charts below show.
  const cards = healthCards(store, site, stateRange(now), now, figures, checks);
  const split = splitCards(cards);
  // R352: the check asked for takes the top when it is not Good; any other name reads as the worst.
  const first = split.attention.find((c) => c.id === asked && c.rating !== "none");
  const attention =
    first === undefined ? split.attention : [first, ...split.attention.filter((c) => c !== first)];
  const { good } = split;
  const ratingOf = (id: CheckId): Rating => cards.find((c) => c.id === id)?.rating ?? "none";
  const days = dayStates(store, site, window);
  const requests = store
    .checkFigures(site, window.from, window.to)
    .days.reduce((n, d) => n + d.requests, 0);
  const notFound = pathCard(store, site, window, {
    title: SHARE_CHECKS.notFound.title,
    head: "Paths not found",
    chart: shareChart(store, site, range, now, window, "notFound", ratingOf("notFound")),
    name: "path_404",
    dataset: "daily_paths_404",
    empty: NO_404_ROWS_NOTE,
  });
  const failing = pathCard(store, site, window, {
    title: SHARE_CHECKS.errors.title,
    head: "Paths with server errors",
    chart: shareChart(store, site, range, now, window, "errors", ratingOf("errors")),
    name: "path_5xx",
    dataset: "daily_paths_5xx",
    empty: NO_5XX_ROWS_NOTE,
  });
  const goodIds = new Set(good.map((c) => c.id));
  const blocked = blockedCard(store, site, window);
  const agents = agentsCard(store, site, window);
  const served = servedCard(store, range, now, site);
  const watched = watchedCard(store, site, window, watchedPaths, goodIds.has("watched"));
  // R284: watched paths and blocked requests are rows while their check is Good and cards otherwise.
  const sections = [
    { fold: watched, open: !goodIds.has("watched") },
    { fold: blocked, open: !goodIds.has("blocked") },
    { fold: agents, open: false },
    { fold: served, open: false },
  ];
  const rows = sections.filter((s) => !s.open).map((s) => foldRow(s.fold));
  const parts = [notFound, failing, blocked, agents, served, watched];
  return {
    estimate: parts.some((p) => p.estimate),
    markup: html`<div class="hl">
${renderHeading(cards)}${
  attention.length === 0
    ? null
    : html`<div class="hl-checks">
${attention.map((c) =>
  renderCard(c, c.rating === "none" ? null : vitalChart(store, site, range, window, now, c.id)),
)}</div>
`
}${renderGoodList(good, days)}${
  requests > 0
    ? html`<p class="hl-muted">${formatNumber(requests)} requests in the range<span class="visually-hidden"> · every count per day is in the figures table</span></p>
`
    : null
}<div class="hl-pair">
${notFound.markup}${failing.markup}</div>
${sections.flatMap((s) => (s.open ? [foldCard(s.fold)] : []))}${
  rows.length === 0
    ? null
    : html`<section class="card hl-folds">
${rows}</section>
`
}</div>`,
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
    end: new Date(Math.max(range.drawn.end.getTime(), floorDay(range.start).getTime())),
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
