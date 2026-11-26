// The Bots and blocked requests sections of a site page: requests stopped by security rules, the
// most blocked paths and the share of each client class (R36, R39 to R43, R52).
import { floorDay } from "../collection/window";
import { dayWindow, NO_DATA_NOTE, TOP_LIMIT } from "./breakdowns";
import {
  filterMark,
  type NamedSeries,
  ownLabel,
  peakOfSeries,
  renderChartCard,
  renderSeriesChart,
  renderSeriesTable,
} from "./chart";
import { CLASS_LABELS, CLIENT_CLASSES, type ClientClass, classifyUserAgent } from "./client-class";
import { dueEnd } from "./due";
import { emptyNote, pathSection, type Section } from "./errors";
import { html, type SafeHtml } from "./escape";
import { renderExplain } from "./explain";
import type { ResolvedRange } from "./range";
import type { ReportingStore } from "./read-store";
import { buildPoints, formatValue, type Point } from "./series";
import { periodHead, plain, type TermKey, withTerm } from "./terms";

/** The rules drawn as their own segment; the rest of the rules share one "other rules" segment. */
export const CHART_RULES = 8;
/** The most user agents listed with their class. */
export const USER_AGENT_LIMIT = 20;
export const OTHER_RULES = "other rules";
export const NO_RULE_NAME = "(no description)";
export const NO_BLOCKED_NOTE = "No requests stopped by security rules are stored for this range.";
export const NO_USER_AGENTS_NOTE = "No names given by visitors are stored for this range.";
export const NO_USER_AGENT = "(empty)";

type Window = { from: string; to: string; due: number };

const byte = (x: string, y: string) => Buffer.compare(Buffer.from(x), Buffer.from(y));

function ruleSection(
  store: ReportingStore,
  site: string,
  range: ResolvedRange,
  now: Date,
  window: Window,
): Section {
  const resolution = range.resolution === "month" ? "month" : "day";
  const noun = resolution === "month" ? "month" : "day";
  const found = store.securityRuleSeries(
    site,
    window.from,
    window.to,
    resolution === "month" ? 7 : 10,
  );
  if (found.buckets.length === 0) {
    const note = emptyNote(store, "security_rules", site, window.due);
    return {
      estimate: false,
      markup: html`<section id="blocked">
<h2>${withTerm("blocked")}</h2>
<p>${note}</p>
</section>`,
    };
  }
  // Per rule: its count in each bucket and in the whole range.
  const perRule = new Map<string, Map<string, number>>();
  const totals = new Map<string, number>();
  const perBucket = new Map<string, number>();
  for (const c of found.counts) {
    const buckets = perRule.get(c.rule) ?? new Map<string, number>();
    buckets.set(c.key, (buckets.get(c.key) ?? 0) + c.requests);
    perRule.set(c.rule, buckets);
    totals.set(c.rule, (totals.get(c.rule) ?? 0) + c.requests);
    perBucket.set(c.key, (perBucket.get(c.key) ?? 0) + c.requests);
  }
  const ranked = [...totals].sort((a, b) => b[1] - a[1] || byte(a[0], b[0])).map(([rule]) => rule);
  // The span is whole days, so that daily buckets line up whatever the range start is.
  const span = {
    start: floorDay(range.start),
    end: new Date(Math.max(range.end.getTime(), floorDay(range.start).getTime())),
  };
  const stored = new Map(found.buckets.map((b) => [b.key, b.days * 24]));
  const sampled = new Set(found.buckets.filter((b) => b.sampled).map((b) => b.key));
  const dueDay = dueEnd(now, "day");
  // A bucket with stored days and no row for a rule blocked none of it: zero, not a gap.
  const pointsOf = (figure: (key: string) => number): Point[] =>
    buildPoints(
      span,
      resolution,
      new Map(found.buckets.map((b) => [b.key, figure(b.key)])),
      sampled,
      stored,
      dueDay,
    );
  // The app's own labels are marked `own`, so that a stored rule with the same text stays distinct;
  // the grouped rest never shares a key with a stored rule, as it has none.
  const ruleName = (rule: string) =>
    rule === "" ? { name: NO_RULE_NAME, own: true } : { name: rule, own: false };
  const rulePoints = (rule: string) => pointsOf((key) => perRule.get(rule)?.get(key) ?? 0);
  const rest = (listed: readonly string[], key: string) =>
    (perBucket.get(key) ?? 0) -
    listed.reduce((sum, rule) => sum + (perRule.get(rule)?.get(key) ?? 0), 0);

  const drawn = ranked.slice(0, CHART_RULES);
  const chartSeries: NamedSeries[] = drawn.map((rule, i) => ({
    ...ruleName(rule),
    cls: `s${i}`,
    points: rulePoints(rule),
  }));
  if (ranked.length > drawn.length) {
    chartSeries.push({
      name: OTHER_RULES,
      own: true,
      cls: `s${CHART_RULES}`,
      points: pointsOf((key) => rest(drawn, key)),
    });
  }
  const listed = ranked.slice(0, TOP_LIMIT);
  const tableSeries = listed.map((rule, i) => ({
    ...ruleName(rule),
    // The chart draws the first CHART_RULES of these; the readout names those and the total.
    read: i < CHART_RULES,
    points: rulePoints(rule),
  }));
  if (ranked.length > listed.length) {
    tableSeries.push({
      name: OTHER_RULES,
      own: true,
      read: false,
      points: pointsOf((key) => rest(listed, key)),
    });
  }
  const estimate = found.buckets.some((b) => b.sampled);
  const legend = html`<p>Chart segments, bottom to top: ${chartSeries.map((s, i) => html`${i === 0 ? "" : ", "}${ownLabel(s)}`)}.</p>`;
  const none = ranked.length === 0;
  const period = periodHead(resolution);
  const emptyTable = renderSeriesTable({
    caption: `Requests stopped by security rules per ${noun} by rule`,
    period,
    series: [{ name: plain("requests"), own: true, points: pointsOf(() => 0) }],
  });
  return {
    estimate,
    markup: html`<section id="blocked">
<h2>${withTerm("blocked")}</h2>
${none ? html`<p>${NO_BLOCKED_NOTE}</p>\n` : null}${
  none
    ? html`${renderExplain(["blocked", "requests", "total", "utc"], { scan: String(emptyTable) })}
${emptyTable}`
    : renderChartCard({
        readout: peakOfSeries(chartSeries),
        chart: renderSeriesChart({
          title: `Requests stopped by security rules, ${site}, per ${noun}`,
          description: `Stacked bar chart of requests stopped by security rules for ${site}, one bar per ${noun}, by rule. The same figures follow as a table.`,
          series: chartSeries,
        }),
        legend: html`${legend}\n`,
        table: renderSeriesTable({
          caption: `Requests stopped by security rules per ${noun} by rule`,
          period,
          series: tableSeries,
        }),
        explain: {
          terms: ["blocked", "ruleNames", "total", "utc"],
          notes: [
            `The chart draws the ${CHART_RULES} rules with the most requests and groups the rest; the table lists up to ${TOP_LIMIT}.`,
          ],
        },
      })
}
</section>`,
  };
}

/** R41: a share carries the same marks as the counts it is made of. */
export function percent(part: number, whole: number, estimate = false, partial = false): string {
  if (whole === 0) return "n/a";
  const share = `${((part / whole) * 100).toFixed(1)}%`;
  if (estimate) return `~${share} (${partial ? "estimate, partial" : "estimate"})`;
  return partial ? `${share} (partial)` : share;
}

/** R36: the client classes and the most frequent user agents, over whole due UTC days. */
export function renderClients(
  store: ReportingStore,
  site: string,
  range: ResolvedRange,
  now: Date,
): { readonly estimate: boolean; readonly markup: SafeHtml } {
  const window = dayWindow(range, now);
  // Every stored user agent, not only the top ones: the shares are over all of them.
  const result = store.breakdown(site, window.from, window.to, {
    edge: "user_agent",
    browser: null,
    rank: "edge",
    limit: Number.MAX_SAFE_INTEGER,
  });
  const days = result.edge.complete;
  if (days === 0) {
    const note = emptyNote(store, "daily_user_agents", site, window.due);
    return {
      estimate: false,
      markup: html`<section id="client-classes">
<h2>${withTerm("clients")}</h2>
<p>${note}</p>
</section>
<section id="user-agents">
<h2>${withTerm("userAgents")}</h2>
<p>${note}</p>
</section>`,
    };
  }
  const partial = days < window.due;
  const estimate = result.edge.sampled;
  const notes = partial
    ? [
        html`<p>Partial: Cloudflare data covers ${days} of ${window.due} whole days of this range.</p>\n`,
      ]
    : [];
  const sums = new Map<ClientClass, number>(CLIENT_CLASSES.map((c) => [c, 0]));
  for (const r of result.rows) {
    const cls = classifyUserAgent(r.value);
    sums.set(cls, (sums.get(cls) ?? 0) + (r.edge ?? 0));
  }
  // What the stored breakdown left in its own "other" row is unknown: empty or other.
  sums.set("empty-or-other", (sums.get("empty-or-other") ?? 0) + (result.other?.edge ?? 0));
  const total = [...sums.values()].reduce((a, b) => a + b, 0);
  const cell = (n: number) => formatValue(n, estimate, partial);
  const empty = total === 0;
  const sharesTable = html`<div class="scroll">
<table>
<caption>Requests by who is asking for ${site}</caption>
<thead><tr><th scope="col">${plain("clients")}</th><th scope="col">${plain("requests")}</th><th scope="col">${plain("share")}</th></tr></thead>
<tbody>
${CLIENT_CLASSES.map((c) => html`<tr><th scope="row">${CLASS_LABELS[c]}</th><td>${cell(sums.get(c) ?? 0)}</td><td>${percent(sums.get(c) ?? 0, total, estimate, partial)}</td></tr>\n`)}<tr><th scope="row">${plain("total")}</th><td>${cell(total)}</td><td>${percent(total, total, estimate, partial)}</td></tr>
</tbody>
</table>
</div>
`;
  const sharesExplain = renderExplain(
    [
      "clients",
      "requests",
      "share",
      "total",
      "clientBrowser",
      "clientCrawler",
      "clientScript",
      "clientUnknown",
    ],
    {
      notes: [
        'Worked out now from the stored names visitors give. A crawler that names itself is taken at its word, not verified. Requests Cloudflare grouped as "other" count as unidentified.',
      ],
      scan: String(sharesTable),
    },
  );
  const shares = empty
    ? html`<p>${NO_DATA_NOTE}</p>\n`
    : html`${sharesExplain === null ? null : html`${sharesExplain}\n`}${sharesTable}`;
  const top = result.rows.slice(0, USER_AGENT_LIMIT);
  const listTable = html`<div class="scroll"${filterMark(plain("userAgents"), top.length)}>
<table>
<caption>${plain("userAgents")} for ${site}, up to ${USER_AGENT_LIMIT}</caption>
<thead><tr><th scope="col">${plain("userAgent")}</th><th scope="col">${plain("kind")}</th><th scope="col">${plain("requests")}</th></tr></thead>
<tbody>
${top.map((r) => html`<tr><th scope="row">${r.value === "" ? html`<em class="own">${NO_USER_AGENT}</em>` : r.value}</th><td>${CLASS_LABELS[classifyUserAgent(r.value)]}</td><td>${cell(r.edge ?? 0)}</td></tr>\n`)}</tbody>
</table>
</div>
`;
  const kinds = [...new Set(top.map((r) => classifyUserAgent(r.value)))];
  const kindTerms: Readonly<Record<ClientClass, TermKey>> = {
    browser: "clientBrowser",
    crawler: "clientCrawler",
    script: "clientScript",
    "empty-or-other": "clientUnknown",
  };
  const listExplain = renderExplain(
    ["userAgents", "userAgent", "kind", "requests", ...kinds.map((k) => kindTerms[k])],
    { scan: String(listTable) },
  );
  const list =
    top.length === 0
      ? html`<p>${NO_USER_AGENTS_NOTE}</p>\n`
      : html`${listExplain === null ? null : html`${listExplain}\n`}${listTable}`;
  return {
    estimate,
    markup: html`<section id="client-classes">
<h2>${withTerm("clients")}</h2>
${notes}${shares}</section>
<section id="user-agents">
<h2>${withTerm("userAgents")}</h2>
<p>Total of ${cell(total)} requests over ${days} days.</p>
${notes}${list}</section>`,
  };
}

/** R36: blocked requests by rule and the most blocked paths, over whole due UTC days. */
export function renderBlocked(
  store: ReportingStore,
  site: string,
  range: ResolvedRange,
  now: Date,
): { readonly markup: SafeHtml; readonly estimate: boolean } {
  const window = dayWindow(range, now);
  const summed =
    window.due === 0
      ? "No whole UTC day of this range has ended yet, so there is nothing to show below."
      : `The figures below add up whole UTC days, ${window.from} up to, not including, ${window.to}.`;
  const rules = ruleSection(store, site, range, now, window);
  const blockedPaths = pathSection(store, site, window, {
    id: "blocked-paths",
    title: plain("blockedPaths"),
    term: "blockedPaths",
    name: "security_path",
    dataset: "security_paths",
    empty: NO_BLOCKED_NOTE,
    note: "Each day keeps only its 100 most stopped addresses, so counts for less often stopped addresses can be missing.",
  });
  return {
    estimate: rules.estimate || blockedPaths.estimate,
    markup: html`<section id="bots">
<h2>${plain("botsAndBlocked")}</h2>
<p>${summed}</p>
</section>
${rules.markup}
${blockedPaths.markup}`,
  };
}
