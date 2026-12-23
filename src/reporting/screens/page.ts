// One page of a site over time (R45, F3): the hero with the page's visits, its change, the last
// hit on the phone and its page views as a quiet second figure. Nothing else. Reads only.
import type { LastHit } from "../last-hit";
import type { PageView, RangeChoice } from "../queries";
import { pageHref, siteHref } from "../routes";
import { hero } from "../ui/chart";
import { changeLine } from "../ui/components";
import { formatNumber } from "../ui/format";
import { type Html, html } from "../ui/html";

const plural = (n: number, word: string) => `${formatNumber(n)} ${word}${n === 1 ? "" : "s"}`;

/** The page's title block: the path, then its title and site under it. */
export function pageHeading(view: PageView): Html {
  const note =
    view.title === null || view.title === "" ? view.site.host : `${view.title} · ${view.site.host}`;
  return html`<div class="pt"><h1>${view.page}</h1><small>${note}</small></div>`;
}

/** Where the back arrow leads: the page's site at the same range. */
export const backHref = (view: PageView, range: RangeChoice) => siteHref(view.site.host, range);

/** The body of a page's screen: its hero, with page views named in each bar's reading. */
export function pageBody(view: PageView, lastHit: LastHit | null): Html {
  const { site, page, series } = view;
  const last =
    lastHit === null
      ? ""
      : html`<p class="live ph-only${lastHit.warn ? " warn" : ""}">${lastHit.text}</p>`;
  const views =
    series.pageViews === null
      ? ""
      : html`<p class="pv">${plural(series.pageViews, "page view")}</p>`;
  return hero({
    id: "page",
    range: view.range,
    today: view.today,
    series,
    pageViews: true,
    href: (link) => pageHref(site.host, page, link),
    lines: html`${changeLine(series, view.range, view.today)}${last}${views}`,
  });
}
