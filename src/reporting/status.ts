import type { Clock } from "../collection/clock";
import { isPlanRefusal } from "../collection/limits";
import { RUN_INTERVAL_MS } from "../collection/scheduler";
import { DAY_MS } from "../collection/window";
import { datasetUnavailable } from "./breakdowns";
import { card } from "./card";
import { type Chrome, renderChrome } from "./chrome";
import { formatTime, formatWeekday, timeAs, timeDay, timeDayShort } from "./dates";
import { html, type SafeHtml } from "./escape";
import { renderPage } from "./layout";
import { CHEVRON } from "./pages-list";
import { GAP_SOURCES, type GapReport, type ReportingStore, type RunEntry } from "./read-store";
import { parseQuery } from "./rules";
import { formatNumber } from "./series";
import { metricRefused } from "./speed";
import { renderStateMark, renderStateShape, type State } from "./state-mark";
import { statusNoun, statusWord } from "./terms";

/** Reasons come from the run log and from Cloudflare's answers: cut them for display. */
export const MAX_REASON_CHARS = 500;

/** R129: the failures listed, newest first; the rest are counted. */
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

/** One failed run, or the failed runs of one tick that gave the same reason. */
export interface FailureRow {
  readonly at: string;
  /** Null when every dataset of the run failed. */
  readonly datasets: readonly string[] | null;
  readonly reason: string | null;
  /** When the next successful run of every one of these datasets ended; null while one has not. */
  readonly retriedAt: string | null;
}

export interface RunCounts {
  readonly total: number;
  readonly failed: number;
  /** Failed runs with a dataset that has had no successful run since. */
  readonly notRetried: number;
}

export interface StatusModel {
  readonly now: string;
  readonly datasets: readonly DatasetStatus[];
  readonly sites: readonly string[];
  /** When the newest successful run of any dataset ended. */
  readonly lastCopy: string | null;
  /** When the next run is due: one interval after the newest run began. */
  readonly nextCopy: string | null;
  readonly storedSince: string | null;
  readonly storeBytes: number | null;
  readonly runs: RunCounts;
  readonly failures: readonly FailureRow[];
  /** Failed rows beyond `MAX_FAILURES_SHOWN`. */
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

/** For each line of the log, when the dataset next ended a successful run, or null. */
function retries(entries: readonly RunEntry[]): (string | null)[] {
  const next = new Map<string, string>();
  const out: (string | null)[] = Array.from({ length: entries.length }, () => null);
  for (let i = entries.length - 1; i >= 0; i--) {
    const entry = entries[i];
    if (entry === undefined) continue;
    out[i] = next.get(entry.dataset) ?? null;
    if (entry.outcome === "ok") next.set(entry.dataset, entry.endedAt);
  }
  return out;
}

/** A run that began before the window's cut is only partly in it: leave it out. It does not start with the first dataset. */
function withoutPartialRun(entries: readonly RunEntry[], first: string | undefined): RunEntry[] {
  const [head] = runsOf(entries, first);
  if (head === undefined || first === undefined || head[0]?.dataset === first) {
    return [...entries];
  }
  return entries.slice(head.length);
}

/**
 * Failed runs and their rows. A refusal by the plan, for a kind the site's notice already names as
 * unavailable, is not a failure: the collection logs it on every run.
 */
function failuresOf(
  all: readonly RunEntry[],
  first: string | undefined,
  planRefused: ReadonlySet<string>,
): { rows: FailureRow[]; counts: RunCounts } {
  const entries = withoutPartialRun(all, first);
  const retried = retries(entries);
  const at = new Map<RunEntry, string | null>(entries.map((e, i) => [e, retried[i] ?? null]));
  const rows: FailureRow[] = [];
  let failedRuns = 0;
  let notRetried = 0;
  const runs = runsOf(entries, first);
  for (const run of runs) {
    const failed = run.filter(
      (e) => e.outcome !== "ok" && !(planRefused.has(e.dataset) && isPlanRefusal(e.reason)),
    );
    if (failed.length === 0) continue;
    failedRuns++;
    if (failed.some((e) => at.get(e) === null)) notRetried++;
    const byReason = new Map<string | null, RunEntry[]>();
    for (const entry of failed) {
      byReason.set(entry.reason, [...(byReason.get(entry.reason) ?? []), entry]);
    }
    for (const [reason, group] of byReason) {
      const times = group.map((e) => at.get(e) ?? null);
      const first = group[0];
      if (first === undefined) continue;
      rows.push({
        at: first.endedAt,
        datasets:
          group.length === run.length && run.length > 1 ? null : group.map((e) => e.dataset),
        reason,
        retriedAt: times.includes(null) ? null : ((times as string[]).sort().at(-1) ?? null),
      });
    }
  }
  return { rows, counts: { total: runs.length, failed: failedRuns, notRetried } };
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

export function truncateReason(reason: string): string {
  const chars = [...reason.slice(0, MAX_REASON_CHARS * 2)];
  return chars.length > MAX_REASON_CHARS || reason.length > MAX_REASON_CHARS * 2
    ? `${chars.slice(0, MAX_REASON_CHARS).join("")}...`
    : reason;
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
    // The plan refusing a kind is the site's notice, not a failure of the collection.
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
  // A site the plan does not provide the kind for is told in its own notice, not as an empty scope.
  const empty = gaps.empty.filter((scope) => !kind.unavailableFor.includes(scope));
  // The zone's one scope is an internal key: it reads as "nothing stored yet".
  const named = empty.filter((scope) => scope !== "zone");
  if (named.length > 0) parts.push(`nothing stored for ${named.join(", ")}`);
  if (named.length < empty.length) parts.push("nothing stored yet");
  return parts.length === 0 ? late : { what: parts.join("; "), rank: 1 };
}

interface Reading {
  readonly state: State;
  readonly word: string;
  readonly stopped: boolean;
  readonly fine: readonly DatasetStatus[];
  /** Worst first. */
  readonly problems: readonly { readonly kind: DatasetStatus; readonly what: string }[];
}

/**
 * R130: the state, and each kind of data sorted: folded, or with a problem. As on the board, a kind
 * that some sites do not provide still folds; the site's notice says what is not available.
 */
function read(model: StatusModel): Reading {
  const now = Date.parse(model.now);
  const limit = STOPPED_AFTER_RUNS * RUN_INTERVAL_MS;
  const stopped = model.lastCopy !== null && now - Date.parse(model.lastCopy) > limit;
  const stale = (iso: string) => now - Date.parse(iso) > limit;
  const sorted = model.datasets.map((kind) => {
    return { kind, problem: problemOf(kind, stale) };
  });
  const problems = sorted
    .flatMap((s) => (s.problem === null ? [] : [{ kind: s.kind, ...s.problem }]))
    .sort((a, b) => a.rank - b.rank)
    .map(({ kind, what }) => ({ kind, what }));
  const fine = sorted.filter((s) => s.problem === null).map((s) => s.kind);
  if (model.lastCopy === null) {
    return { state: "bad", word: "Nothing has been collected yet", stopped: false, fine, problems };
  }
  if (stopped) return { state: "bad", word: "Collection has stopped", stopped, fine, problems };
  if (problems.length > 0) {
    const [worst] = problems;
    const more = problems.length - 1;
    const word = `${statusWord(worst?.kind.name ?? "")}: ${worst?.what ?? ""}${more > 0 ? ` and ${more} more` : ""}`;
    return { state: "warn", word, stopped, fine, problems };
  }
  return { state: "good", word: "Collecting normally", stopped, fine, problems };
}

const clock = (iso: string): SafeHtml => timeAs(iso, formatTime(iso));
const sameDay = (a: string, b: string) => a.slice(0, 10) === b.slice(0, 10);
/** "Sat 22 Nov, 03:05 UTC". */
const withDay = (iso: string): SafeHtml => timeAs(iso, `${formatWeekday(iso)}, ${formatTime(iso)}`);

function leadView(model: StatusModel, reading: Reading): SafeHtml {
  const last = model.lastCopy;
  const next = model.nextCopy;
  const at = (iso: string) => (sameDay(iso, model.now) ? clock(iso) : withDay(iso));
  let line: SafeHtml;
  if (last === null) line = html`No run has copied anything from Cloudflare yet.`;
  else if (reading.stopped || next === null) {
    line = html`Last copy from Cloudflare at ${at(last)}.`;
  } else {
    line = html`Last copy from Cloudflare at ${at(last)}, the next ${next > model.now ? "at" : "was due at"} ${at(next)}.`;
  }
  return html`<div class="status-lead">
<h1>${renderStateMark(reading.state, reading.word)}</h1>
<p>${line}</p>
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

function retriedWords(runs: RunCounts): string {
  if (runs.failed === 0) return "none failed";
  if (runs.notRetried > 0)
    return `${formatNumber(runs.failed)} failed, ${formatNumber(runs.notRetried)} not retried yet`;
  if (runs.failed === 1) return "1 failed, retried";
  return `${formatNumber(runs.failed)} failed, ${runs.failed === 2 ? "both" : "all"} retried`;
}

function factsView(model: StatusModel): SafeHtml {
  return html`<dl class="card facts">
<div><dt>Sites</dt><dd class="big">${formatNumber(model.sites.length)}</dd></div>
<div><dt>Stored since</dt><dd class="big">${model.storedSince === null ? "nothing yet" : timeDay(model.storedSince.slice(0, 10))}</dd></div>
${
  model.storeBytes === null
    ? null
    : html`<div><dt>Store size</dt><dd class="big">${formatSize(model.storeBytes)}</dd></div>
`
}<div><dt>Runs in ${RUN_WINDOW_DAYS} days</dt><dd class="big">${formatNumber(model.runs.total)}</dd><dd class="note">${retriedWords(model.runs)}</dd></div>
</dl>
`;
}

function list(items: readonly string[]): string {
  if (items.length < 2) return items.join("");
  return `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`;
}

/** What a site's missing kinds are, in a sentence that says why. */
function reasonSentence(kinds: readonly string[]): string {
  const browser = kinds.filter(isBrowser).map(statusNoun);
  const edge = kinds.filter((k) => !isBrowser(k)).map(statusNoun);
  const sentences: string[] = [];
  if (browser.length > 0) {
    sentences.push(
      browser.length > 1
        ? `${list(browser)} need Cloudflare Web Analytics on this site.`
        : `Collecting ${browser[0]} needs Cloudflare Web Analytics on this site.`,
    );
  }
  if (edge.length > 0) sentences.push(`The Cloudflare plan does not provide ${list(edge)}.`);
  if (edge.length === 0)
    sentences.push("Everything Cloudflare counts as requests arrive is still collected.");
  const first = sentences[0] ?? "";
  sentences[0] = first.charAt(0).toUpperCase() + first.slice(1);
  return sentences.join(" ");
}

function unavailableView(model: StatusModel): SafeHtml[] {
  return model.sites.flatMap((site) => {
    const kinds = model.datasets.filter((d) => d.unavailableFor.includes(site)).map((d) => d.name);
    if (kinds.length === 0) return [];
    return [
      html`<section class="banner warn notice">${renderStateShape("warn", "Warning")}<div class="notice-body"><span class="notice-title">Not available for ${site}</span>
<p>${reasonSentence(kinds)}</p>
</div></section>
`,
    ];
  });
}

function problemsView(reading: Reading): SafeHtml | null {
  if (reading.problems.length === 0) return null;
  // One problem, and the title already says it word for word: the notice would only repeat it.
  if (reading.problems.length === 1 && reading.state === "warn") return null;
  return html`<section class="banner warn notice">${renderStateShape("warn", "Warning")}<div class="notice-body"><span class="notice-title">Not up to date</span>
${reading.problems.map(({ kind, what }) => html`<p>${statusWord(kind.name)}: ${what}.</p>\n`)}</div></section>
`;
}

function foldView(reading: Reading): SafeHtml | null {
  const n = reading.fine.length;
  if (n === 0) return null;
  // "All up to date, no gaps" is said only when no kind has a problem; otherwise the kinds that are up to date are counted.
  const title =
    reading.problems.length === 0
      ? `${formatNumber(n)} ${n === 1 ? "kind" : "kinds"} of data, all up to date, no gaps`
      : `${formatNumber(n)} of ${formatNumber(n + reading.problems.length)} kinds of data up to date`;
  return html`<section class="card rows-only">
<details>
<summary class="more-row">${renderStateMark("good", html`<b>${title}</b>`)}<span class="more">Show each${CHEVRON}</span></summary>
<ul class="rows kinds">
${reading.fine.map(
  (kind) =>
    html`<li><span class="name">${statusWord(kind.name)}</span><span class="grain quiet">${kind.grain}</span><span class="when quiet">${
      kind.lastSuccess === null
        ? ""
        : kind.grain === "Hourly"
          ? clock(kind.lastSuccess)
          : timeDayShort(kind.lastSuccess.slice(0, 10))
    }</span></li>\n`,
)}</ul>
</details>
</section>
`;
}

function datasetsIn(row: FailureRow): string {
  if (row.datasets === null) return "All";
  const words = [...new Set(row.datasets.map(statusWord))];
  return words.length > 3 ? `${formatNumber(words.length)} kinds of data` : list(words);
}

function failuresView(model: StatusModel): SafeHtml | null {
  if (model.failures.length === 0) return null;
  const retried = (row: FailureRow) => {
    if (row.retriedAt === null) return html`Not retried yet`;
    return html`Retried ${sameDay(row.retriedAt, row.at) ? timeAs(row.retriedAt, formatTime(row.retriedAt).replace(" UTC", "")) : withDay(row.retriedAt)}`;
  };
  return card({
    title: "Recent failures",
    endsWithRows: true,
    body: html`<ul class="rows failures">
${model.failures.map(
  (row) =>
    html`<li><span>${withDay(row.at)}</span><span>${datasetsIn(row)}: ${truncateReason(row.reason ?? "no reason recorded")}</span><span class="retried">${retried(row)}</span></li>\n`,
)}${
  model.moreFailures > 0
    ? html`<li><span class="quiet">and ${model.moreFailures} earlier in the last ${RUN_WINDOW_DAYS} days</span></li>\n`
    : null
}</ul>
`,
  });
}

/** The chrome of the status page when the caller names no sites to lead to: the bottom bar leads to Sites. */
function statusChrome(model: StatusModel): Chrome {
  const query = parseQuery(new URLSearchParams(), new Date(model.now));
  if (!query.ok) throw new Error("the default query is always valid");
  return renderChrome({ kind: "status", query, leads: { busiest: null, worst: null } });
}

/** R47, R129, R130, R140: the state, the facts, what is wrong, and the rest folded; times in UTC with the ISO form in `datetime`. */
export function renderStatus(model: StatusModel, chrome?: Chrome): SafeHtml {
  const reading = read(model);
  return renderPage(
    "Collection status",
    html`<div class="status">
${leadView(model, reading)}${factsView(model)}${unavailableView(model)}${problemsView(reading)}${foldView(reading)}${failuresView(model)}</div>`,
    {
      chrome: chrome ?? statusChrome(model),
    },
  );
}
