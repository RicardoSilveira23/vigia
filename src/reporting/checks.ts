// Plain functions: no I/O. Rates one site on its checks over the last 30 whole days (R349, R59) and
// picks each site's worst one for its banner (R153, R352). The banners, the site row and the Health cards all read
// this one result, so they cannot disagree.
import { formatDay, timeDay } from "./dates";
import { html, type SafeHtml } from "./escape";
import { formatNumber } from "./series";
import type { State } from "./state-mark";
import { plain } from "./terms";

/** R58: every threshold of the Checks table, in one place. Shares are percentages. */
export const THRESHOLDS = {
  /** Fewer requests than this in the range and a share is not rated (R59). */
  minRequests: 200,
  serverErrors: { warnShare: 0.4, warnDay: 3, badShare: 1 },
  blocked: { warnShare: 5 },
  /** The median daily LCP at the 75th percentile, in seconds; the rating is for a figure above. */
  speed: { warnSeconds: 2.5, badSeconds: 4 },
  /** The cache hit ratio, in percent; the rating is for a figure below. */
  cache: { warnBelow: 45 },
  /** Due hours with no stored row; at least this many is a warning. */
  collection: { warnHours: 1 },
  /** The 404 share of requests, in percent; the rating is for a share at or above. */
  notFound: { warnShare: 2, badShare: 5 },
  /** The median daily INP at the 75th percentile, in milliseconds; the rating is for a figure above. */
  inp: { warnMs: 200, badMs: 500 },
  /** The median daily CLS at the 75th percentile; the rating is for a figure above. */
  cls: { warn: 0.1, bad: 0.25 },
} as const;

export const CHECK_IDS = [
  "errors",
  "blocked",
  "speed",
  "cache",
  "notFound",
  "responsiveness",
  "visualStability",
  "watched",
] as const;
export type CheckId = (typeof CHECK_IDS)[number];

const LABELS: Readonly<Record<CheckId, string>> = {
  errors: plain("errors"),
  blocked: plain("blocked"),
  speed: plain("speed"),
  cache: plain("cache"),
  notFound: "Pages not found",
  responsiveness: plain("responsiveness"),
  visualStability: "Layout shift",
  watched: "Watched paths",
};

/** A rated check is good, warning or bad; one with nothing to rate is not measured. */
export type Rating = State | "none";

export interface Check {
  readonly id: CheckId;
  readonly label: string;
  readonly rating: Rating;
  /** The word beside the state mark: Good, Warning, Bad or Not measured (R94). */
  readonly word: string;
  /** The figure behind the rating, as text. */
  readonly figure: string;
  /** One sentence a reader can act on. */
  readonly sentence: string;
  /** The same sentence as markup: a date in it sits in a `time` element (R140). */
  readonly sentenceMarkup: SafeHtml;
  /** The sentence as a banner writes it, first letter lower-cased, its date still in a `time` element (R140, R153). */
  readonly bannerMarkup?: SafeHtml;
}

/** A figure that is not stored (`null`) or that the plan does not provide (`"unavailable"`). */
type Source<T> = T | "unavailable" | null;

export interface RangeFigures {
  /** The requests and 5xx requests of each complete day of the range. */
  readonly status: Source<{
    readonly days: readonly {
      readonly day: string;
      readonly requests: number;
      readonly serverErrors: number;
    }[];
  }>;
  /** Requests of the same days, and the requests blocked or challenged. */
  readonly blocked: Source<{ readonly requests: number; readonly blocked: number }>;
  /** The median of the stored daily LCP values, in seconds. */
  readonly speed: Source<{ readonly median: number }>;
  /** Requests and cached requests from the hourly rows. */
  readonly cache: Source<{ readonly requests: number; readonly cached: number }>;
  /** The requests and 404 requests of the complete days of the range. */
  readonly notFound?: Source<{ readonly requests: number; readonly notFoundCount: number }>;
  /** The median of the stored daily INP values, in milliseconds. */
  readonly inp?: Source<{ readonly median: number }>;
  /** The median of the stored daily CLS values. */
  readonly cls?: Source<{ readonly median: number }>;
  /** Each watched path with stored days in the range: its requests and its 5xx requests. */
  readonly watched?: Source<{
    readonly paths: readonly {
      readonly pattern: string;
      readonly requests: number;
      readonly serverErrors: number;
    }[];
  }>;
}

/** R94: the word of each state, from the table of terms. */
export const STATE_WORD: Readonly<Record<State, string>> = {
  good: plain("good"),
  warn: plain("warn"),
  bad: plain("bad"),
};

export const NOT_MEASURED = plain("notMeasured");
export const ALL_CLEAR = plain("allClear");

/** `part` is at least `percent` of `whole`, without a division that could round across the line. */
function atLeast(part: number, whole: number, percent: number): boolean {
  return part * 100 >= percent * whole - 1e-9;
}

const pct = (part: number, whole: number) => `${((part / whole) * 100).toFixed(1)}%`;

function make(
  id: CheckId,
  rating: State,
  figure: string,
  sentence: string,
  markup: SafeHtml = html`${sentence}`,
  bannerMarkup?: SafeHtml,
): Check {
  const word = STATE_WORD[rating];
  const check = { id, label: LABELS[id], rating, word, figure, sentence, sentenceMarkup: markup };
  return bannerMarkup === undefined ? check : { ...check, bannerMarkup };
}

function notMeasured(id: CheckId, reason: string): Check {
  return {
    id,
    label: LABELS[id],
    rating: "none",
    word: NOT_MEASURED,
    figure: NOT_MEASURED,
    sentence: `${LABELS[id]}: not measured, ${reason}`,
    sentenceMarkup: html`${LABELS[id]}: not measured, ${reason}`,
  };
}

/** R59: why a check has nothing to rate. */
function missing(id: CheckId, source: "unavailable" | null, few = false): Check {
  if (source === "unavailable") return notMeasured(id, "the plan does not provide the data");
  return notMeasured(id, few ? `fewer than ${THRESHOLDS.minRequests} requests` : "no data stored");
}

interface Peak {
  readonly day: string;
  readonly errors: number;
  readonly requests: number;
}

/** The day with the highest 5xx share; `null` when no day has requests. */
function peakDay(days: readonly { day: string; requests: number; serverErrors: number }[]) {
  let peak: Peak | null = null;
  for (const d of days) {
    if (d.requests <= 0) continue;
    if (peak === null || d.serverErrors * peak.requests > peak.errors * d.requests) {
      peak = { day: d.day, errors: d.serverErrors, requests: d.requests };
    }
  }
  return peak;
}

/** The peak 5xx share, such as `6.1% on 18 Nov 2026`; `null` when there is none. */
export function serverErrorPeak(source: RangeFigures["status"]): SafeHtml | null {
  if (source === null || source === "unavailable") return null;
  const peak = peakDay(source.days);
  return peak === null ? null : html`${pct(peak.errors, peak.requests)} on ${timeDay(peak.day)}`;
}

/** R59: why a check has no rating, as `notMeasured` words it; the empty string when it has one. */
export function notMeasuredReason(check: Check): string {
  const prefix = `${check.label}: not measured, `;
  return check.rating === "none" && check.sentence.startsWith(prefix)
    ? check.sentence.slice(prefix.length)
    : "";
}

function rateErrors(source: RangeFigures["status"]): Check {
  if (source === null || source === "unavailable") return missing("errors", source);
  const requests = source.days.reduce((n, d) => n + d.requests, 0);
  if (requests < THRESHOLDS.minRequests) return missing("errors", null, true);
  const errors = source.days.reduce((n, d) => n + d.serverErrors, 0);
  const t = THRESHOLDS.serverErrors;
  const peak = peakDay(source.days);
  const share = pct(errors, requests);
  const peakShare = peak === null ? "" : pct(peak.errors, peak.requests);
  const peakText = peak === null ? "" : `${peakShare} on ${formatDay(peak.day)}`;
  const peakMarkup = peak === null ? html`` : html`${peakShare} on ${timeDay(peak.day)}`;
  const figure = peak === null ? share : `${share} of requests, peak ${peakText}`;
  const peaking = (lead: string): Check["sentence"] =>
    `Server errors are ${share} of requests${peak === null ? "" : `, ${lead} ${peakText}`}`;
  const peakingMarkup = (lead: string) =>
    html`Server errors are ${share} of requests${peak === null ? null : html`, ${lead} ${peakMarkup}`}`;
  const dayHigh = peak !== null && atLeast(peak.errors, peak.requests, t.warnDay);
  if (atLeast(errors, requests, t.badShare)) {
    return make("errors", "bad", figure, peaking("peaking at"), peakingMarkup("peaking at"));
  }
  if (atLeast(errors, requests, t.warnShare)) {
    return make("errors", "warn", figure, peaking("peaking at"), peakingMarkup("peaking at"));
  }
  if (dayHigh)
    return make(
      "errors",
      "warn",
      figure,
      `Server errors peaked at ${peakText}`,
      html`Server errors peaked at ${peakMarkup}`,
    );
  return make("errors", "good", figure, `Server errors are ${share} of requests`);
}

function rateBlocked(source: RangeFigures["blocked"]): Check {
  if (source === null || source === "unavailable") return missing("blocked", source);
  if (source.requests < THRESHOLDS.minRequests) return missing("blocked", null, true);
  const share = pct(Math.min(source.blocked, source.requests), source.requests);
  if (atLeast(source.blocked, source.requests, THRESHOLDS.blocked.warnShare)) {
    return make(
      "blocked",
      "warn",
      share,
      `Requests stopped by security rules are high at ${share}`,
    );
  }
  return make("blocked", "good", share, `Requests stopped by security rules are ${share}`);
}

/** The median LCP as text, for the check and for the site row. */
export function lcpText(median: number): string {
  return `${median.toFixed(2)} s`;
}

/** The range's 5xx share of requests as text; `null` when nothing is stored or there are no requests. */
export function serverErrorShare(source: RangeFigures["status"]): string | null {
  if (source === null || source === "unavailable") return null;
  const requests = source.days.reduce((n, d) => n + d.requests, 0);
  if (requests <= 0) return null;
  return pct(
    source.days.reduce((n, d) => n + d.serverErrors, 0),
    requests,
  );
}

function rateSpeed(source: RangeFigures["speed"]): Check {
  if (source === null || source === "unavailable") return missing("speed", source);
  const lcp = lcpText(source.median);
  const t = THRESHOLDS.speed;
  if (source.median > t.badSeconds)
    return make("speed", "bad", lcp, `Pages are slow to load: ${lcp}`);
  if (source.median > t.warnSeconds)
    return make("speed", "warn", lcp, `Pages are slow to load: ${lcp}`);
  return make("speed", "good", lcp, `Pages load quickly: ${lcp}`);
}

function rateCache(source: RangeFigures["cache"]): Check {
  if (source === null || source === "unavailable") return missing("cache", source);
  if (source.requests < THRESHOLDS.minRequests) return missing("cache", null, true);
  const cached = Math.min(source.cached, source.requests);
  const share = pct(cached, source.requests);
  if (cached * 100 < THRESHOLDS.cache.warnBelow * source.requests - 1e-9) {
    return make("cache", "warn", share, `Share served by Cloudflare is low at ${share}`);
  }
  return make("cache", "good", share, `Share served by Cloudflare is ${share}`);
}

function rateNotFound(source: RangeFigures["notFound"]): Check {
  if (source === undefined || source === null || source === "unavailable") {
    return missing("notFound", source === "unavailable" ? source : null);
  }
  if (source.requests < THRESHOLDS.minRequests) return missing("notFound", null, true);
  const notFoundCount = Math.min(source.notFoundCount, source.requests);
  const share = pct(notFoundCount, source.requests);
  const t = THRESHOLDS.notFound;
  if (atLeast(notFoundCount, source.requests, t.badShare)) {
    return make(
      "notFound",
      "bad",
      share,
      `Requests for pages that do not exist are high at ${share}`,
    );
  }
  if (atLeast(notFoundCount, source.requests, t.warnShare)) {
    return make("notFound", "warn", share, `Requests for pages that do not exist are ${share}`);
  }
  return make("notFound", "good", share, `Requests for pages that do not exist are ${share}`);
}

function rateInp(source: RangeFigures["inp"]): Check {
  if (source === undefined || source === null || source === "unavailable") {
    return missing("responsiveness", source === "unavailable" ? source : null);
  }
  const ms = `${Math.round(source.median)} ms`;
  const t = THRESHOLDS.inp;
  if (source.median > t.badMs)
    return make("responsiveness", "bad", ms, `Pages are slow to react: ${ms}`);
  if (source.median > t.warnMs)
    return make("responsiveness", "warn", ms, `Pages are slow to react: ${ms}`);
  return make("responsiveness", "good", ms, `Pages react quickly: ${ms}`);
}

function rateCls(source: RangeFigures["cls"]): Check {
  if (source === undefined || source === null || source === "unavailable") {
    return missing("visualStability", source === "unavailable" ? source : null);
  }
  const value = source.median.toFixed(2);
  const t = THRESHOLDS.cls;
  if (source.median > t.bad)
    return make("visualStability", "bad", value, `Pages jump around while loading: ${value}`);
  if (source.median > t.warn)
    return make("visualStability", "warn", value, `Pages jump around while loading: ${value}`);
  return make("visualStability", "good", value, `Pages hold still while loading: ${value}`);
}

/** The rating of one watched path by its 5xx share, as the server-error check rates it; a path under the minimum of requests is not rated. */
export function rateWatchedPath(requests: number, serverErrors: number): State | null {
  if (requests < THRESHOLDS.minRequests) return null;
  const t = THRESHOLDS.serverErrors;
  if (atLeast(serverErrors, requests, t.badShare)) return "bad";
  if (atLeast(serverErrors, requests, t.warnShare)) return "warn";
  return "good";
}

function rateWatched(source: RangeFigures["watched"]): Check {
  if (source === undefined || source === null || source === "unavailable") {
    return missing("watched", source === "unavailable" ? source : null);
  }
  if (source.paths.length === 0) return missing("watched", null);
  const rated = source.paths.flatMap((p) => {
    const rating = rateWatchedPath(p.requests, p.serverErrors);
    return rating === null ? [] : [{ p, rating }];
  });
  // Paths under the minimum of requests are not rated; with none rated there is nothing to say.
  if (rated.length === 0) return missing("watched", null, true);
  const fine = rated.filter((r) => r.rating === "good").length;
  const figure = `${formatNumber(fine)} of ${formatNumber(rated.length)} fine`;
  const worst = rated.find((r) => r.rating === "bad") ?? rated.find((r) => r.rating === "warn");
  if (worst === undefined) {
    return make(
      "watched",
      "good",
      figure,
      "Every watched path answered without many server errors",
    );
  }
  return make(
    "watched",
    worst.rating,
    figure,
    `A watched path answered with server errors: ${worst.p.pattern}`,
  );
}

/** R58, R350: the checks of one site, in a fixed order. Hours that were not collected are no check: they are a note. */
export function rateChecks(figures: RangeFigures): readonly Check[] {
  return [
    rateErrors(figures.status),
    rateBlocked(figures.blocked),
    rateSpeed(figures.speed),
    rateCache(figures.cache),
    rateNotFound(figures.notFound),
    rateInp(figures.inp),
    rateCls(figures.cls),
    rateWatched(figures.watched),
  ];
}

export interface Entry {
  readonly site: string;
  readonly check: Check;
  readonly state: State;
  /** R353: how many other checks of the site are not Good. */
  readonly more: number;
}

/** R349: the whole days a check is rated over, ending yesterday, whatever range or step is shown. */
export const STATE_DAYS = 30;

/** R351: the words that say which days a state covers when the page shows another range or step. */
export const STATE_WINDOW = "last 30 days";

/** R352, R353: the checks rated warning or bad other than `worst`, bad before warning, each group in the order of the checks. */
export function otherChecks(checks: readonly Check[], worst: Check | null): readonly Check[] {
  const failing = (wanted: Rating) => checks.filter((c) => c.rating === wanted && c !== worst);
  return [...failing("bad"), ...failing("warn")];
}

/**
 * R352: the check the band shows: the one `wanted` when it is rated warning or bad, else the worst.
 * A name that is unknown, Good or not measured reads as the worst, never as an error.
 */
export function pickCheck(
  checks: readonly Check[],
  wanted: CheckId | undefined,
): { check: Check; state: State } | null {
  const asked = checks.find((c) => c.id === wanted);
  if (asked !== undefined && (asked.rating === "bad" || asked.rating === "warn")) {
    return { check: asked, state: asked.rating };
  }
  return worstCheck(checks);
}

/** R153: a site's worst check rated warning or bad, bad before warning, the first in the order of the checks on a tie; null when none. */
export function worstCheck(checks: readonly Check[]): { check: Check; state: State } | null {
  for (const wanted of ["bad", "warn"] as const) {
    const check = checks.find((c) => c.rating === wanted);
    if (check !== undefined) return { check, state: wanted };
  }
  return null;
}

/** R153: one entry per site with a check rated warning or bad, bad first, then warning, each group in site order. */
export function bannerEntries(
  sites: readonly { readonly site: string; readonly checks: readonly Check[] }[],
): readonly Entry[] {
  const entries: Entry[] = [];
  for (const wanted of ["bad", "warn"] as const) {
    for (const { site, checks } of sites) {
      const worst = worstCheck(checks);
      if (worst?.state === wanted) {
        entries.push({ site, ...worst, more: otherChecks(checks, worst.check).length });
      }
    }
  }
  return entries;
}

export interface SiteStatus {
  /** The worst state among the rated checks; `null` when no check is rated. */
  readonly state: State | null;
  /** The checks rated warning or bad. */
  readonly toCheck: number;
  /** R60: "N to check", "All clear", or "Not measured" when no check could be rated. */
  readonly text: string;
}

/** R60: a site's status from the same checks that feed the banners. */
export function siteStatus(checks: readonly Check[]): SiteStatus {
  const toCheck = checks.filter((c) => c.rating === "warn" || c.rating === "bad").length;
  let state: State | null = null;
  for (const c of checks) {
    if (c.rating === "none") continue;
    if (c.rating === "bad" || state === null || (c.rating === "warn" && state === "good")) {
      state = c.rating;
    }
  }
  const text = toCheck > 0 ? `${toCheck} to check` : state === null ? NOT_MEASURED : ALL_CLEAR;
  return { state, toCheck, text };
}

/** R82: the entries shown, and the rest that sit behind the disclosure. */
export const SHOWN_ENTRIES = 3;

/**
 * R282: the state of one day of a check, by the check's own limits. `requests` and `count` are a
 * day's requests and its 404 or 5xx requests (a share, rated as the range is); `value` is a day's
 * 75th percentile of a browser-measured figure, in the check's unit (seconds, milliseconds, score).
 * `null` for a day with no figures, and for a check that has no figures per day.
 */
export function rateDay(
  id: CheckId,
  figure: { readonly requests: number; readonly count: number } | { readonly value: number } | null,
): State | null {
  if (figure === null) return null;
  if ("value" in figure) {
    const [warn, bad] =
      id === "speed"
        ? [THRESHOLDS.speed.warnSeconds, THRESHOLDS.speed.badSeconds]
        : id === "responsiveness"
          ? [THRESHOLDS.inp.warnMs, THRESHOLDS.inp.badMs]
          : id === "visualStability"
            ? [THRESHOLDS.cls.warn, THRESHOLDS.cls.bad]
            : [null, null];
    if (warn === null || bad === null) return null;
    return figure.value > bad ? "bad" : figure.value > warn ? "warn" : "good";
  }
  if (figure.requests <= 0) return null;
  const count = Math.min(figure.count, figure.requests);
  const [warnShare, badShare] =
    id === "errors"
      ? [THRESHOLDS.serverErrors.warnShare, THRESHOLDS.serverErrors.badShare]
      : id === "notFound"
        ? [THRESHOLDS.notFound.warnShare, THRESHOLDS.notFound.badShare]
        : [null, null];
  if (warnShare === null || badShare === null) return null;
  return atLeast(count, figure.requests, badShare)
    ? "bad"
    : atLeast(count, figure.requests, warnShare)
      ? "warn"
      : "good";
}
