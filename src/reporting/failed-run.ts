// R368: the newest hourly run, when it failed, and the notice every page carries for it. Plain
// functions over the store's interface: the reporting side only reads.
import { hourlyTotals } from "../collection/hourly";
import { RUN_INTERVAL_MS } from "../collection/scheduler";
import { type RunNotice, runNotice } from "../errors/catalogue";
import { splitCode } from "../errors/reason";
import { formatTime, timeAs } from "./dates";
import { html, type SafeHtml } from "./escape";
import type { ReportingStore } from "./read-store";

export interface FailedRun {
  /** When the failed run ended. */
  readonly at: string;
  /** When the newest successful hourly run ended, the time of the figures shown; null when none has. */
  readonly figuresFrom: string | null;
  /** When the next run is due: one run interval after the failed one. */
  readonly next: string;
  /** The catalogue's words for the run's code, or the general entry's. */
  readonly notice: RunNotice;
}

/** "06:00": a time of day as the notice and Collection status write it, without the zone. */
export function clockTime(iso: string): string {
  return formatTime(iso).replace(" UTC", "");
}

/** The newest run of the hourly dataset, the one the footer's time reads, when it failed; null when it did not. */
export function failedRun(store: ReportingStore): FailedRun | null {
  const { lastSuccess, lastFailure } = store.runSummary(hourlyTotals.name);
  if (lastFailure === null) return null;
  if (lastSuccess !== null && lastSuccess.endedAt >= lastFailure.endedAt) return null;
  const code = lastFailure.reason === null ? undefined : splitCode(lastFailure.reason).code;
  return {
    at: lastFailure.endedAt,
    figuresFrom: lastSuccess?.endedAt ?? null,
    next: new Date(Date.parse(lastFailure.endedAt) + RUN_INTERVAL_MS).toISOString(),
    notice: runNotice(code),
  };
}

/** The cause with the run's time put in where the catalogue's words leave it. */
export function noticeCause(run: FailedRun): SafeHtml {
  const [before = "", after = ""] = run.notice.cause.split("{time}");
  return html`${before}${timeAs(run.at, clockTime(run.at))}${after}`;
}

/**
 * R368, frame H8: one tile in the band with the cause and the fix; a refused token or permission
 * adds the link to the page where the token is made, in a new tab and with no referrer. The
 * address is the catalogue's fixed one, never built from a stored value.
 */
export function renderRunNotice(run: FailedRun): SafeHtml {
  const link = run.notice.link;
  return html`<div class="run-failed"><p>${noticeCause(run)} ${run.notice.fix}</p>${
    link === undefined
      ? null
      : html`<a href="${link}" target="_blank" rel="noreferrer noopener">Open the token<span aria-hidden="true">&nbsp;↗</span><span class="visually-hidden"> (opens in a new tab)</span></a>`
  }</div>
`;
}
