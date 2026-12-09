// R267, R269: the overview's two cards, Rising and Falling. Only reads.
import { dayWindow, PAGES_SPEC } from "./breakdowns";
import { card, rowFigure } from "./card";
import { renderChange } from "./change-mark";
import { html, type SafeHtml } from "./escape";
import { type Direction, MIN_VIEWS, type Mover, type RankedMover, rankMovers } from "./movers";
import {
  candidates,
  compareSite,
  estimateOf,
  partialOf,
  type SiteComparison,
} from "./path-changes";
import type { ResolvedRange } from "./range";
import type { ReportingStore } from "./read-store";
import { isPagePath } from "./rules";
import { plain } from "./terms";

const NO_PRECEDING_LINE = "There is no preceding range to compare page views with.";
const NO_PATH_DATA_LINE = "There is no path data to compare for this range and the one before it.";
const NONE = { rising: null, falling: null };

/** R269: what an empty list says. */
export function emptyLine(direction: Direction): string {
  return `No page with ${MIN_VIEWS} page views or more ${direction === "rising" ? "rose" : "fell"}.`;
}

interface Candidate extends Mover {
  readonly comparison: SiteComparison;
}

function rows(
  shown: readonly RankedMover<Candidate>[],
  href: (site: string, path: string) => string,
): SafeHtml | null {
  if (shown.length === 0) return null;
  const items = shown.map((e) => {
    const views = rowFigure({
      cls: "c-views",
      label: plain("pageViews"),
      value: e.now,
      estimate: e.comparison.sampledNow,
      partial: partialOf(e.comparison),
    });
    const change = renderChange(e.change, {
      estimate: estimateOf(e.comparison),
      partial: partialOf(e.comparison),
      figurePartial: partialOf(e.comparison),
    });
    const inner = html`<span class="c-path"><span class="trunc">${e.path}</span>
<span class="c-site"><span class="visually-hidden">${plain("site")}: </span>${e.site}</span></span>
${views}
<span class="c-change"><span class="visually-hidden">${plain("change")}: </span>${change}</span>
`;
    // A stored value no address can carry is shown as text, not linked (R52).
    return isPagePath(e.path)
      ? html`<li><a class="mover-row" href="${href(e.site, e.path)}">
${inner}</a></li>
`
      : html`<li><div class="mover-row">
${inner}</div></li>
`;
  });
  return html`<ul class="movers">
${items}</ul>
`;
}

/**
 * R267: Rising and Falling over all sites, each a card of at most four pages, or one line saying
 * why there are none. A site with no path data is left out (without a note).
 */
export function renderMovers(
  store: ReportingStore,
  sites: readonly string[],
  range: ResolvedRange,
  now: Date,
  href: (site: string, path: string) => string,
): { readonly markup: SafeHtml; readonly estimate: boolean } {
  const cards = (lists: Record<Direction, SafeHtml | null>, line: string | null) =>
    html`<div class="list-pair movers-pair">${(["rising", "falling"] as const).map((direction) =>
      card({
        id: direction,
        title: plain(direction),
        unit: "page views",
        aside: "against the period before",
        body:
          lists[direction] ??
          html`<p class="note">${line ?? emptyLine(direction)}</p>
`,
        endsWithRows: lists[direction] !== null,
      }),
    )}</div>
`;
  if (range.previous === null) return { markup: cards(NONE, NO_PRECEDING_LINE), estimate: false };
  const window = dayWindow(range, now);
  const found: Candidate[] = [];
  for (const site of sites) {
    const comparison = compareSite(store, site, range, PAGES_SPEC, window);
    if (typeof comparison === "string") continue;
    for (const c of candidates(store, site, comparison, PAGES_SPEC.limit)) {
      found.push({ ...c, site, comparison });
    }
  }
  if (found.length === 0) return { markup: cards(NONE, NO_PATH_DATA_LINE), estimate: false };
  const rising = rankMovers(found, "rising");
  const falling = rankMovers(found, "falling");
  return {
    estimate: [...rising, ...falling].some((e) => estimateOf(e.comparison)),
    markup: cards({ rising: rows(rising, href), falling: rows(falling, href) }, null),
  };
}
