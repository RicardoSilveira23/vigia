// R264: the one sentence the overview opens with. Plain functions: no I/O.
import { bannerSaid } from "./banner";
import type { Check } from "./checks";
import { html, type SafeHtml } from "./escape";
import { type ChangeValue, formatNumber } from "./series";
import type { State } from "./state-mark";

/** A site with a check that is not Good, worst first, as `bannerEntries` orders them. */
export interface Needing {
  readonly site: string;
  readonly check: Check;
  readonly state: State;
  /** R353: how many other checks of the site are not Good. */
  readonly more?: number | undefined;
  /** The check's share in words (R137); null when it has none. */
  readonly count: string | null;
  /** The site's Health tab, the range kept; the check's section is added here. */
  readonly href: string;
}

export interface SentenceInput {
  /** How many sites the overview lists; with none there is no sentence. */
  readonly sites: number;
  /** Visits summed over all sites; null when none is stored in the range. */
  readonly visits: number | null;
  /** The change of the sum against the preceding range, or the words that stand in place of one. */
  readonly change: ChangeValue;
  /** The preceding range in words: "the 30 days before". */
  readonly earlier: string;
  readonly needing: readonly Needing[];
  /** R351: the page shows other days than the last 30, so the state says so. */
  readonly window?: boolean | undefined;
}

/** R264: the preceding range in words, from the length of the range in days. */
export function earlierName(days: number, range: string): string {
  if (range === "24h") return "the 24 hours before";
  if (range === "12m") return "the 12 months before";
  return days === 1 ? "the day before" : `the ${formatNumber(days)} days before`;
}

/** R264: how the change reads; a percentage is rounded to a whole number. */
export function changeWords(change: ChangeValue, earlier: string): string {
  if (typeof change === "number") {
    const percent = Math.round(Math.abs(change));
    if (percent === 0) return `the same as ${earlier}`;
    return `${formatNumber(percent)}% ${change > 0 ? "more" : "fewer"} than ${earlier}`;
  }
  if (change === "incomplete data") return "with the earlier data incomplete";
  return "with no earlier figures to compare";
}

/** R264: the opening sentence of the overview; null when there is no site. */
export function renderSentence(input: SentenceInput): SafeHtml | null {
  if (input.sites === 0) return null;
  const { visits, needing } = input;
  const first = needing[0];
  const look =
    first === undefined
      ? null
      : // On a line of its own, so the total and what needs a look read apart; the space keeps the words apart as text.
        html` <span class="look-line"><a class="look-link" href="${first.href}#check-${first.check.id}">${first.site}</a>${
          needing.length > 1 ? ` and ${formatNumber(needing.length - 1)} more` : null
        } ${needing.length > 1 ? "need" : "needs"} a look: ${bannerSaid(first.check, first.count, true, { more: first.more, window: input.window })}.</span>`;
  if (visits === null) return html`<strong>No visits</strong> are stored for this range.${look}`;
  const figure = `${formatNumber(visits)} ${visits === 1 ? "visit" : "visits"}`;
  return html`<strong>${figure}</strong>, ${changeWords(input.change, input.earlier)}.${look}`;
}
