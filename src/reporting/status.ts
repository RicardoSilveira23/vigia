import type { Clock } from "../collection/clock";
import { isPlanRefusal } from "../collection/limits";
import { RUN_INTERVAL_MS } from "../collection/scheduler";
import { DAY_MS } from "../collection/window";
import { type ErrorCode, entryOf, GENERAL_RUN_CODE } from "../errors/catalogue";
import { splitCode } from "../errors/reason";
import { datasetUnavailable } from "./breakdowns";
import { type Chrome, renderChrome } from "./chrome";
import { formatDayShort, formatWeekday, timeAs, timeDay, timeDayShort } from "./dates";
import { html, type SafeHtml } from "./escape";
import { clockTime, type FailedRun, failedRun } from "./failed-run";
import { renderPage } from "./layout";
import { CHEVRON } from "./pages-list";
import { GAP_SOURCES, type GapReport, type ReportingStore, type RunEntry } from "./read-store";
import { parseQuery } from "./rules";
import { formatNumber } from "./series";
import { metricRefused } from "./speed";
import { renderStateMark, type State } from "./state-mark";
import { statusNoun, statusWord } from "./terms";

/** R129: the failure rows listed, newest first; the rest are counted. */
export const MAX_FAILURES_SHOWN = 10;

/** The days of runs the page counts and lists. */
export const RUN_WINDOW_DAYS = 30;

/** A last copy older than this many runs' intervals means collection has stopped. */
const STOPPED_AFTER_RUNS = 2;

export interface DatasetStatus {
  readonly name: string;
  readonly grain: "Hourly" | "Daily";
  readonly lastSuccess: string | null;
  readonly lastFailure: { readonly endedAt: string; readonly reason: string | null } | null;
  /** The sites for which this kind of data is not available, by the run log or the plan. */
  readonly unavailableFor: readonly string[];
  readonly gaps: GapReport | null;
}

/**
 * One failed run, or consecutive failed runs that failed alike: the same code for the same kinds
 * of data. A run whose kinds failed for different codes gives a row per code.
 */
export interface FailureRow {
  /** When the first run of the row ended. */
  readonly from: string;
  /** When the last run of the row ended; `from` for a row of one run. */
  readonly to: string;
  readonly runs: number;
  /** Null when every dataset of the run failed. */
  readonly datasets: readonly string[] | null;
  /** The catalogue's code of the reason; a reason without one has the general code. */
  readonly code: ErrorCode;
}

export interface RunCounts {
  readonly total: number;
  readonly failed: number;
}

export interface StatusModel {
  readonly now: string;
  readonly datasets: readonly DatasetStatus[];
  readonly sites: readonly string[];
  /** When the newest successful run of any dataset ended. */
  readonly lastCopy: string | null;
  /** When the next run is due: one interval after the newest run began. */
  readonly nextCopy: string | null;
  /** R368: the newest hourly run, when it failed. */
  readonly failed: FailedRun | null;
  readonly storedSince: string | null;
  readonly storeBytes: number | null;
  readonly runs: RunCounts;
  readonly failures: readonly FailureRow[];
  /** Failure rows beyond `MAX_FAILURES_SHOWN`. */
  readonly moreFailures: number;
}

const isBrowser = (dataset: string) => dataset.startsWith("browser_");

/**
 * A run of the collection is one pass over the datasets: the first dataset, or a dataset already in
 * the pass, starts the next.
 */
function runsOf(entries: readonly RunEntry[], first: string | undefined): RunEntry[][] {
  const runs: RunEntry[][] = [];
  let seen = new Set<string>();
  for (const entry of entries) {
    if (runs.length === 0 || seen.has(entry.dataset) || entry.dataset === first) {
      runs.push([]);
      seen = new Set();
    }
    seen.add(entry.dataset);
    runs[runs.length - 1]?.push(entry);
  }
  return runs;
}

/** A run that began before the window's cut is only partly in it: leave it out. It does not start with the first dataset. */
function withoutPartialRun(entries: readonly RunEntry[], first: string | undefined): RunEntry[] {
  const [head] = runsOf(entries, first);
  if (head === undefined || first === undefined || head[0]?.dataset === first) {
    return [...entries];
  }
  return entries.slice(head.length);
}

/** The code of a stored reason; one without a code the catalogue knows has the general one (R368). */
export function reasonCode(reason: string | null): ErrorCode {
  return (reason === null ? undefined : splitCode(reason).code) ?? GENERAL_RUN_CODE;
}

type OpenRow = { -readonly [K in keyof FailureRow]: FailureRow[K] };

/**
 * Failed runs and their rows, oldest first. A refusal by the plan, for a kind the plan does not
 * provide for a site, is not a failure: the collection logs it on every run. A row goes on while
 * the next run fails alike, so twelve failed hours read as one span.
 */
function failuresOf(
  all: readonly RunEntry[],
  first: string | undefined,
  planRefused: ReadonlySet<string>,
): { rows: FailureRow[]; counts: RunCounts } {
  const entries = withoutPartialRun(all, first);
  const rows: OpenRow[] = [];
  let failedRuns = 0;
  let open = new Map<string, OpenRow>();
  const runs = runsOf(entries, first);
  for (const run of runs) {
    const failed = run.filter(
      (e) => e.outcome !== "ok" && !(planRefused.has(e.dataset) && isPlanRefusal(e.reason)),
    );
    const next = new Map<string, OpenRow>();
    if (failed.length > 0) failedRuns++;
    const byCode = new Map<ErrorCode, RunEntry[]>();
    for (const entry of failed) {
      const code = reasonCode(entry.reason);
      byCode.set(code, [...(byCode.get(code) ?? []), entry]);
    }
    for (const [code, group] of byCode) {
      const at = group[0]?.endedAt;
      if (at === undefined) continue;
      const datasets =
        group.length === run.length && run.length > 1 ? null : group.map((e) => e.dataset);
      const key = `${code} ${datasets === null ? "*" : datasets.join(",")}`;
      const row = open.get(key);
      if (row === undefined) {
        const started: OpenRow = { from: at, to: at, runs: 1, datasets, code };
        rows.push(started);
        next.set(key, started);
      } else {
        row.to = at;
        row.runs++;
        next.set(key, row);
      }
    }
    open = next;
  }
  return { rows, counts: { total: runs.length, failed: failedRuns } };
}

/** The sites a kind of data is not available for: the run log says so, or the plan refuses it. */
function unavailableSites(
  store: ReportingStore,
  dataset: string,
  sites: readonly string[],
): string[] {
  return sites.filter((site) => {
    if (datasetUnavailable(store, dataset, site, true)) return true;
    if (dataset !== "browser_vitals") return false;
    const notes = store.runSummary(dataset).lastSuccess?.unavailable ?? null;
    return metricRefused(notes, site, "LCP");
  });
}

/** One entry per dataset name, also for one that has never run (R47). */
export function buildStatus(
  store: ReportingStore,
  datasets: readonly string[],
  clock: Clock,
  scopes: { readonly sites: readonly string[]; readonly watched: readonly string[] },
): StatusModel {
  const now = clock.now();
  const entries = store.runsSince(new Date(now.getTime() - RUN_WINDOW_DAYS * DAY_MS).toISOString());
  const kinds = datasets.map((name): DatasetStatus => {
    const runs = store.runSummary(name);
    const source = Object.hasOwn(GAP_SOURCES, name) ? GAP_SOURCES[name] : undefined;
    return {
      name,
      grain: source?.kind === "hourly" ? "Hourly" : "Daily",
      lastSuccess: runs.lastSuccess?.endedAt ?? null,
      lastFailure: runs.lastFailure,
      unavailableFor: unavailableSites(store, name, scopes.sites),
      gaps: store.gaps(name, now, scopesOf(name, scopes)),
    };
  });
  const found = failuresOf(
    entries,
    datasets[0],
    new Set(kinds.filter((k) => k.unavailableFor.length > 0).map((k) => k.name)),
  );
  const successes = kinds.flatMap((k) => (k.lastSuccess === null ? [] : [k.lastSuccess]));
  const lastRun = runsOf(entries, datasets[0]).at(-1);
  const started = lastRun?.map((e) => e.startedAt).sort()[0];
  const earliest = scopes.sites.flatMap((site) => {
    const hour = store.earliestHour(site);
    return hour === null ? [] : [hour];
  });
  return {
    now: now.toISOString(),
    datasets: kinds,
    sites: scopes.sites,
    lastCopy: successes.sort().at(-1) ?? null,
    nextCopy:
      started === undefined ? null : new Date(Date.parse(started) + RUN_INTERVAL_MS).toISOString(),
    failed: failedRun(store),
    storedSince: earliest.sort()[0] ?? null,
    storeBytes: store.storeSize(),
    runs: found.counts,
    failures: found.rows.reverse().slice(0, MAX_FAILURES_SHOWN),
    moreFailures: Math.max(0, found.rows.length - MAX_FAILURES_SHOWN),
  };
}

/** What a configured dataset must hold rows for: each site, each watched path, or the zone. */
function scopesOf(
  dataset: string,
  scopes: { readonly sites: readonly string[]; readonly watched: readonly string[] },
): readonly string[] {
  const source = Object.hasOwn(GAP_SOURCES, dataset) ? GAP_SOURCES[dataset] : undefined;
  if (source === undefined) return [];
  if (source.kind === "zone") return ["zone"];
  return source.kind === "watched" ? scopes.watched : scopes.sites;
}

interface Problem {
  readonly what: string;
  /** Lower is worse: a failed or never-run kind, then missing data, then a late copy. */
  readonly rank: number;
}

/** What is wrong with a kind of data, in words; null when nothing is. */
function problemOf(kind: DatasetStatus, stale: (iso: string) => boolean): Problem | null {
  if (kind.lastSuccess === null && kind.lastFailure === null) {
    return { what: "not collected yet", rank: 0 };
  }
  if (
    kind.lastFailure !== null &&
    (kind.lastSuccess === null || kind.lastFailure.endedAt > kind.lastSuccess)
  ) {
    // The plan refusing a kind is the kind's note, not a failure of the collection.
    if (kind.unavailableFor.length > 0 && isPlanRefusal(kind.lastFailure.reason)) return null;
    return { what: "the last run failed", rank: 0 };
  }
  if (kind.lastSuccess === null) return { what: "no run has succeeded", rank: 0 };
  const gaps = kind.gaps;
  const late = stale(kind.lastSuccess) ? { what: "not copied for over two hours", rank: 2 } : null;
  if (gaps === null) return late;
  const parts: string[] = [];
  if (gaps.missing > 0)
    parts.push(`${gaps.missing} ${gaps.unit}${gaps.missing === 1 ? "" : "s"} missing`);
  // A site the plan does not provide the kind for is told in the kind's note, not as an empty scope.
  const empty = gaps.empty.filter((scope) => !kind.unavailableFor.includes(scope));
  // The zone's one scope is an internal key: it reads as "nothing stored yet".
  const named = empty.filter((scope) => scope !== "zone");
  if (named.length > 0) parts.push(`nothing stored for ${named.join(", ")}`);
  if (named.length < empty.length) parts.push("nothing stored yet");
  return parts.length === 0 ? late : { what: parts.join("; "), rank: 1 };
}

interface Reading {
  readonly state: State;
  readonly word: SafeHtml;
  /** Every kind with what is wrong with it, or null; in the configured order. */
  readonly kinds: readonly { readonly kind: DatasetStatus; readonly problem: Problem | null }[];
  /** The kinds with a problem, worst first. */
  readonly problems: readonly { readonly kind: DatasetStatus; readonly what: string }[];
}

/** "06:00" today, "Mon 15 Jan, 06:00" another day. */
function moment(iso: string, now: string): SafeHtml {
  const time = clockTime(iso);
  return timeAs(
    iso,
    iso.slice(0, 10) === now.slice(0, 10) ? time : `${formatWeekday(iso)}, ${time}`,
  );
}

/**
 * R47, R130, R368: the state in words. Nothing collected and a failed newest run come first, then a
 * collection that stopped, then the worst problem of a kind; otherwise all is well.
 */
function read(model: StatusModel): Reading {
  const now = Date.parse(model.now);
  const limit = STOPPED_AFTER_RUNS * RUN_INTERVAL_MS;
  const stale = (iso: string) => now - Date.parse(iso) > limit;
  const kinds = model.datasets.map((kind) => ({ kind, problem: problemOf(kind, stale) }));
  const problems = kinds
    .flatMap((s) => (s.problem === null ? [] : [{ kind: s.kind, ...s.problem }]))
    .sort((a, b) => a.rank - b.rank)
    .map(({ kind, what }) => ({ kind, what }));
  const reading = (state: State, word: SafeHtml) => ({ state, word, kinds, problems });
  if (model.lastCopy === null && model.failed === null) {
    return reading("bad", html`Nothing has been collected yet`);
  }
  if (model.failed !== null) {
    return reading("bad", html`The ${moment(model.failed.at, model.now)} run failed`);
  }
  if (model.lastCopy !== null && stale(model.lastCopy)) {
    return reading("bad", html`Collection has stopped`);
  }
  const [worst] = problems;
  if (worst !== undefined) {
    const more = problems.length - 1;
    return reading(
      "warn",
      html`${statusWord(worst.kind.name)}: ${worst.what}${more > 0 ? ` and ${more} more` : ""}`,
    );
  }
  return reading("good", html`Collecting normally`);
}

/** Frame H7: under the heading, when the figures are from and when the next run is due. */
function leadLine(model: StatusModel, reading: Reading): SafeHtml {
  const at = (iso: string) => moment(iso, model.now);
  const failed = model.failed;
  if (failed !== null) {
    return failed.figuresFrom === null
      ? html`No figures yet, next try at ${at(failed.next)}`
      : html`Figures from ${at(failed.figuresFrom)}, next try at ${at(failed.next)}`;
  }
  const last = model.lastCopy;
  if (last === null) return html`No run has copied anything from Cloudflare yet`;
  const next = model.nextCopy;
  if (reading.state === "bad" || next === null) return html`Last run ${at(last)}`;
  return html`Last run ${at(last)}, next ${next > model.now ? "at" : "was due at"} ${at(next)}`;
}

/** The band of the status page under the header's rows: the state with its dot, and the line under it. */
function leadView(model: StatusModel, reading: Reading): SafeHtml {
  return html`<div class="status-lead">
<h1>${renderStateMark(reading.state, html`<span>${reading.word}</span>`)}</h1>
<p>${leadLine(model, reading)}</p>
</div>
`;
}

/** 212 MB: decimal units, one decimal only below ten. */
export function formatSize(bytes: number): string {
  const units = ["B", "kB", "MB", "GB", "TB"];
  let value = bytes;
  let unit = 0;
  while (value >= 1000 && unit < units.length - 1) {
    value /= 1000;
    unit++;
  }
  const text = unit === 0 || value >= 10 ? String(Math.round(value)) : value.toFixed(1);
  return `${text} ${units[unit]}`;
}

function list(items: readonly string[]): string {
  if (items.length < 2) return items.join("");
  return `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`;
}

/** One hairline row: the name, a small muted line under it, and the value at the right. */
function row(
  name: SafeHtml | string,
  sub: SafeHtml | string | null,
  value: SafeHtml | string | null,
) {
  return html`<span class="st-what"><span class="st-name">${name}</span>${
    sub === null ? null : html`<span class="st-sub">${sub}</span>`
  }</span>${value === null ? null : html`<span class="st-value">${value}</span>`}`;
}

/** A section of the page: a heading with an aside, then its rows. */
function section(id: string, title: string, aside: string | null, rows: SafeHtml): SafeHtml {
  return html`<section class="st-sec" aria-labelledby="${id}">
<div class="st-head"><h2 id="${id}">${title}</h2>${aside === null ? null : html`<p class="st-aside">${aside}</p>`}</div>
${rows}</section>
`;
}

/** "17 Dec, 06:00", "28 Nov, 02:00 to 14:00", or across days "28 Nov, 22:00 to 29 Nov, 03:00". */
function span(row: FailureRow): SafeHtml {
  const day = (iso: string) => formatDayShort(iso.slice(0, 10));
  const start = timeAs(row.from, `${day(row.from)}, ${clockTime(row.from)}`);
  if (row.runs === 1 || row.from === row.to) return start;
  const sameDay = row.from.slice(0, 10) === row.to.slice(0, 10);
  return html`${start} to ${timeAs(row.to, sameDay ? clockTime(row.to) : `${day(row.to)}, ${clockTime(row.to)}`)}`;
}

/** Which data a failure row is about: every kind of every site, or the kinds in words. */
function failedData(row: FailureRow): string {
  if (row.datasets === null) return "Every site.";
  const words = [...new Set(row.datasets.map(statusWord))];
  return words.length > 3 ? `${formatNumber(words.length)} kinds of data.` : `${list(words)}.`;
}

/** Frame H7: a row per failed run or span of runs, newest first, with what failed and why in the catalogue's words. */
function failuresView(model: StatusModel): SafeHtml {
  const rows =
    model.failures.length === 0
      ? html`<li class="st-none">${row("No run failed", null, null)}</li>\n`
      : html`${model.failures.map(
          (failure) =>
            html`<li>${row(span(failure), `${failedData(failure)} ${entryOf(failure.code).title}.`, `${formatNumber(failure.runs)} ${failure.runs === 1 ? "run" : "runs"}`)}</li>\n`,
        )}${
          model.moreFailures > 0
            ? html`<li class="st-none">${row(`and ${formatNumber(model.moreFailures)} earlier`, null, null)}</li>\n`
            : null
        }`;
  return section(
    "st-failed",
    "Failed runs",
    `last ${RUN_WINDOW_DAYS} days`,
    html`<ul class="st-rows">\n${rows}</ul>\n`,
  );
}

/** What a site's missing kinds are, in words that say why. */
function unavailableWords(kind: DatasetStatus): string {
  const sites = list([...kind.unavailableFor]);
  return isBrowser(kind.name)
    ? `needs Cloudflare Web Analytics on ${sites}`
    : `the Cloudflare plan does not provide ${statusNoun(kind.name)} for ${sites}`;
}

/** One kind of data: its name, what is wrong or not available, and when it was last copied. */
function kindRow(model: StatusModel, kind: DatasetStatus, problem: Problem | null): SafeHtml {
  const notes = [
    ...(problem === null ? [] : [problem.what]),
    ...(kind.unavailableFor.length === 0 ? [] : [unavailableWords(kind)]),
  ];
  const sub = notes.length === 0 ? kind.grain : `${kind.grain}, ${notes.join("; ")}`;
  const last = kind.lastSuccess;
  const value =
    last === null
      ? html`never`
      : kind.grain === "Hourly"
        ? moment(last, model.now)
        : timeDayShort(last.slice(0, 10));
  return html`<li>${row(statusWord(kind.name), sub, value)}</li>\n`;
}

/** Frame H7: what the store holds, and the kinds of data folded into one row that opens in place. */
function storeView(model: StatusModel, reading: Reading): SafeHtml {
  const failed = model.runs.failed;
  const behind = reading.problems;
  const [first] = behind;
  const kindsSub =
    first === undefined
      ? "all up to date"
      : behind.length === 1
        ? `${statusWord(first.kind.name)}: ${first.what}`
        : `${formatNumber(behind.length)} not up to date`;
  const n = model.datasets.length;
  const rows = html`<li>${row("Sites", null, formatNumber(model.sites.length))}</li>
<li>${row("Stored since", "every day is a UTC day", model.storedSince === null ? "nothing yet" : timeDay(model.storedSince.slice(0, 10)))}</li>
${
  model.storeBytes === null
    ? null
    : html`<li>${row("Store size", null, formatSize(model.storeBytes))}</li>
`
}<li>${row(`Runs in ${RUN_WINDOW_DAYS} days`, failed === 0 ? "none failed" : `${formatNumber(failed)} failed`, formatNumber(model.runs.total))}</li>
<li class="st-fold"><details>
<summary>${row(html`Kinds of data${CHEVRON}`, kindsSub, formatNumber(n))}</summary>
<ul class="st-rows st-kinds">
${reading.kinds.map(({ kind, problem }) => kindRow(model, kind, problem))}</ul>
</details></li>
`;
  return section("st-store", "Store", null, html`<ul class="st-rows">\n${rows}</ul>\n`);
}

/** The chrome of the status page when the caller names no sites to lead to: the bottom bar leads to Sites. */
function statusChrome(model: StatusModel): Chrome {
  const query = parseQuery(new URLSearchParams(), new Date(model.now));
  if (!query.ok) throw new Error("the default query is always valid");
  return renderChrome({ kind: "status", query, leads: { busiest: null, worst: null } });
}

/**
 * R47, R129, R130, R368, frame H7: in the band the state in words with its dot and when the figures
 * are from; under it the failed runs, then what the store holds with the kinds of data folded.
 */
export function renderStatus(model: StatusModel, chrome?: Chrome): SafeHtml {
  const reading = read(model);
  const used = chrome ?? statusChrome(model);
  return renderPage(
    "Collection status",
    html`<div class="status">
${failuresView(model)}${storeView(model, reading)}</div>`,
    { chrome: used, band: leadView(model, reading) },
  );
}
