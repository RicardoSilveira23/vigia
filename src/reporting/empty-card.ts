// R261: a card with nothing to show says in one sentence what is needed, and links to Collection status when collection is the cause. The sentence for a missing source names the source once.

import { datasetUnavailable } from "./breakdowns";
import { html, type SafeHtml } from "./escape";
import type { ReportingStore } from "./read-store";

/** Why a card has nothing to show. */
export type EmptyCause = "not due" | "plan" | "no referrers" | "not stored";

export const EMPTY_SENTENCES: Readonly<Record<EmptyCause, string>> = {
  "not due": "No whole UTC day of this range has ended yet.",
  plan: "The plan does not provide this view for this site.",
  "no referrers": "Needs Cloudflare Web Analytics on this site.",
  "not stored": "Needs collected data for this range.",
};

/** Time is the cause when no whole day has ended; every other cause is on the collection side. */
export function linksToStatus(cause: EmptyCause): boolean {
  return cause !== "not due";
}

/** The cause of an empty list or share card: nothing due yet, a missing source, a plan without the view, or nothing stored. */
export function emptyCause(
  store: ReportingStore,
  site: string,
  datasets: readonly string[],
  due: number,
  noReferrers: boolean,
): EmptyCause {
  if (due === 0) return "not due";
  // A site with no browser analytics is told what it needs, whether or not the plan refused the view.
  if (noReferrers) return "no referrers";
  return datasets.some((d) => datasetUnavailable(store, d, site, true)) ? "plan" : "not stored";
}

/** The note of an empty card: the one sentence and, where collection is the cause, the link. */
export function emptyCardNote(cause: EmptyCause): SafeHtml {
  const link = linksToStatus(cause) ? html` <a href="/status">Collection status →</a>` : null;
  return html`<p class="note">${EMPTY_SENTENCES[cause]}${link}</p>
`;
}
