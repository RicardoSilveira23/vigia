// One page of a site over time (R45, F3): the hero with the page's visits, its change, the last
// hit on the phone and its page views as a quiet second figure. Nothing else. Reads only.
import type { LastHit } from "../last-hit";
import type { PageView, RangeChoice } from "../queries";
import type { Series } from "../queries/series";
import { pageHref, siteHref } from "../routes";
import { hero } from "../ui/chart";
import { formatChange, formatNumber } from "../ui/format";
import { type Html, html } from "../ui/html";
import { icon } from "../ui/icons";

const plural = (n: number, word: string) => `${formatNumber(n)} ${word}${n === 1 ? "" : "s"}`;

/** The change line under the total: "+7% · 140 more visits", or why there is none (R42). */
export function changeLine(series: Series): Html {
  const { visits, previousVisits, visitsChange } = series;
  if (visitsChange === null || visits === null || previousVisits === null) {
    const why = visits ? "No visits in the period before" : "No visits in this period";
    return html`<p class="chg">${why}</p>`;
  }
  const diff = visits - previousVisits;
  if (diff === 0) {
    return html`<p class="chg"><b class="flat">${icon("flat")}0%</b> · as many visits as before</p>`;
  }
  const up = diff > 0;
  return html`<p class="chg"><b class="${up ? "up" : "down"}">${icon(up ? "rise" : "fall")}${formatChange(visitsChange)}</b> · ${formatNumber(Math.abs(diff))} ${up ? "more" : "fewer"} visits</p>`;
}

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
    lines: html`${changeLine(series)}${last}${views}`,
  });
}
