import { dayWindow, NO_DATA_NOTE } from "./breakdowns";
import { CLASS_LABELS, CLIENT_CLASSES, type ClientClass, classifyUserAgent } from "./client-class";
import { emptyNote } from "./errors";
import { html, type SafeHtml } from "./escape";
import { renderExplain } from "./explain";
import type { ResolvedRange } from "./range";
import { renderRanked } from "./ranked";
import type { ReportingStore } from "./read-store";
import { formatValue } from "./series";
import { plain, type TermKey, withTerm } from "./terms";

/** The rules drawn as their own segment; the rest of the rules share one "other rules" segment. */
export const CHART_RULES = 8;
/** The most user agents listed with their class. */
export const USER_AGENT_LIMIT = 20;
export const OTHER_RULES = "other rules";
export const NO_RULE_NAME = "(no description)";
export const NO_BLOCKED_NOTE = "No requests stopped by security rules are stored for this range.";
export const NO_USER_AGENTS_NOTE = "No names given by visitors are stored for this range.";
export const NO_USER_AGENT = "(empty)";

const _byte = (x: string, y: string) => Buffer.compare(Buffer.from(x), Buffer.from(y));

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
  const sharesTable = html`<div class="tablebox">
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
  const listTable = renderRanked({
    name: plain("userAgents"),
    caption: `${plain("userAgents")} for ${site}, up to ${USER_AGENT_LIMIT}`,
    head: plain("userAgent"),
    columns: [plain("kind"), plain("requests")],
    rows: top.map((r) => ({
      head: r.value === "" ? html`<em class="own">${NO_USER_AGENT}</em>` : r.value,
      cells: [{ text: CLASS_LABELS[classifyUserAgent(r.value)] }, { text: cell(r.edge ?? 0) }],
      figure: r.edge ?? 0,
    })),
    other: null,
    total,
    estimate,
    partial,
  });
  const kinds = [...new Set(top.map((r) => classifyUserAgent(r.value)))];
  const kindTerms: Readonly<Record<ClientClass, TermKey>> = {
    browser: "clientBrowser",
    crawler: "clientCrawler",
    script: "clientScript",
    "empty-or-other": "clientUnknown",
  };
  const listExplain = renderExplain(
    ["userAgents", "userAgent", "kind", "requests", "share", ...kinds.map((k) => kindTerms[k])],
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
