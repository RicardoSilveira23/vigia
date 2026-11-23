import type { Clock } from "../collection/clock";
import { timeKey, timeMoment } from "./dates";
import { html, type SafeHtml } from "./escape";
import { renderPage } from "./layout";
import { GAP_SOURCES, type GapReport, type ReportingStore } from "./read-store";
import { dataKindHeading, plain } from "./terms";

/** Reasons come from the run log and from Cloudflare's answers: cut them for display. */
export const MAX_REASON_CHARS = 500;

export interface DatasetStatus {
  readonly name: string;
  readonly lastSuccess: string | null;
  readonly lastFailure: { readonly endedAt: string; readonly reason: string | null } | null;
  readonly unavailable: string | null;
  readonly gaps: GapReport | null;
}

export interface StatusModel {
  readonly datasets: readonly DatasetStatus[];
}

/** One entry per dataset name, also for one that has never run (R47). */
export function buildStatus(
  store: ReportingStore,
  datasets: readonly string[],
  clock: Clock,
  scopes: { readonly sites: readonly string[]; readonly watched: readonly string[] },
): StatusModel {
  const now = clock.now();
  return {
    datasets: datasets.map((name) => {
      const runs = store.runSummary(name);
      return {
        name,
        lastSuccess: runs.lastSuccess?.endedAt ?? null,
        lastFailure: runs.lastFailure,
        unavailable: runs.lastSuccess?.unavailable ?? null,
        gaps: store.gaps(name, now, scopesOf(name, scopes)),
      };
    }),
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

function gapsView(gaps: GapReport | null): SafeHtml {
  if (gaps === null) return html`not checked`;
  const empty =
    gaps.empty.length === 0 ? null : html`<p>nothing stored for: ${gaps.empty.join(", ")}</p>`;
  if (gaps.missing === 0) return gaps.empty.length === 0 ? html`none` : html`${empty}`;
  const unit = gaps.unit;
  const more = gaps.ranges - gaps.shown.length;
  return html`${empty}
${gaps.missing} missing ${unit}s in ${gaps.ranges} ${gaps.ranges === 1 ? "range" : "ranges"}
<ul>
${gaps.shown.map((range) => html`<li>${range.scope}: ${timeKey(range.from)} to ${timeKey(range.to)} (${range.count})</li>\n`)}
</ul>
${more > 0 ? html`<p>and ${more} earlier</p>` : null}`;
}

function datasetView(status: DatasetStatus): SafeHtml {
  const never = status.lastSuccess === null && status.lastFailure === null;
  return html`<section>
<h2>${dataKindHeading(status.name)}</h2>
${never ? html`<p>No run recorded yet.</p>` : null}
<dl>
<dt>${plain("lastSuccess")}</dt>
<dd>${status.lastSuccess === null ? "none" : timeMoment(status.lastSuccess)}</dd>
<dt>${plain("lastFailure")}</dt>
<dd>${
    status.lastFailure === null
      ? "none"
      : html`${timeMoment(status.lastFailure.endedAt)}: ${truncateReason(status.lastFailure.reason ?? "no reason recorded")}`
  }</dd>
<dt>${plain("gaps")}</dt>
<dd>${gapsView(status.gaps)}</dd>
<dt>${plain("unavailable")}</dt>
<dd>${status.unavailable === null ? "none" : truncateReason(status.unavailable)}</dd>
</dl>
</section>
`;
}

/** R47, R140: times are UTC ISO strings, written as a reader would, with the ISO form in `datetime`. */
export function renderStatus(model: StatusModel): SafeHtml {
  return renderPage(
    "Status",
    html`<h1>${plain("statusPage")}</h1>
<p>For each kind of data: the latest runs, the hours or days missing from the store, and what the account's plan does not provide.</p>
${model.datasets.map(datasetView)}`,
  );
}
