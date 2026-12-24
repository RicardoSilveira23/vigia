// One page of a site over time (R45, F3): the hero with the page's visits, its change, the last
// hit on the phone and its page views as a quiet second figure, then where its visits came from
// (R413, P1). Nothing else. Reads only.
import { PAIR_KINDS } from "../../store";
import type { LastHit } from "../last-hit";
import { isSource, type PageView, type RangeChoice } from "../queries";
import { pageHref, siteHref, sourceHref } from "../routes";
import { dayName, hero } from "../ui/chart";
import { changeLine } from "../ui/components";
import { formatNumber } from "../ui/format";
import { type Html, html } from "../ui/html";
import { panels } from "../ui/panels";

const plural = (n: number, word: string) => `${formatNumber(n)} ${word}${n === 1 ? "" : "s"}`;

/** The page's title block: the path, then its title and site under it. */
export function pageHeading(view: PageView): Html {
  const note =
    view.title === null || view.title === "" ? view.site.host : `${view.title} · ${view.site.host}`;
  return html`<div class="pt"><h1>${view.page}</h1><small>${note}</small></div>`;
}

/** Where the back arrow leads: the page's site at the same range. */
export const backHref = (view: PageView, range: RangeChoice) => siteHref(view.site.host, range);

/**
 * What takes the place of the lists when none has a row: since when sources are counted, if the
 * page's visits all came before (R416). On the day of the upgrade that day is still to come. Nothing
 * for a page without visits in the range.
 */
function noLists({ series, listsSince, today }: PageView): Html {
  if (listsSince === null || (series.visits ?? 0) === 0) return html``;
  const word = listsSince > today ? "from" : "since";
  return html`<div class="site-body"><p class="since">Sources are counted ${word} ${dayName(listsSince, today)}</p></div>`;
}

/** The body of a page's screen: its hero, with page views named in each bar's reading, and its lists. */
export function pageBody(view: PageView, lastHit: LastHit | null, range: RangeChoice): Html {
  const { site, page, series, lists, listsSince } = view;
  const last =
    lastHit === null
      ? ""
      : html`<p class="live ph-only${lastHit.warn ? " warn" : ""}">${lastHit.text}</p>`;
  const views =
    series.pageViews === null
      ? ""
      : html`<p class="pv">${plural(series.pageViews, "page view")}</p>`;
  const top = hero({
    id: "page",
    range: view.range,
    today: view.today,
    series,
    pageViews: true,
    marks: view.marks,
    href: (link) => pageHref(site.host, page, link),
    lines: html`${changeLine(series, view.range, view.today)}${last}${views}`,
  });
  if (PAIR_KINDS.every((kind) => lists[kind].length === 0)) return html`${top}${noLists(view)}`;
  const sources = panels(PAIR_KINDS, lists, {
    note: listsSince === null ? undefined : `Since ${dayName(listsSince, view.today)}`,
    hrefOf: (kind, name) =>
      isSource(kind, name, view.hosts) ? sourceHref(site.host, kind, name, range, page) : null,
  });
  return html`${top}<div class="site-body">${sources}</div>`;
}
