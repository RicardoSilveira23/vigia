// One page of a site over time: its visits, how often it was opened and its part of the site's visits,
// then where its visits came from (R413). Reads only.
import { barVisits, type PageView, type RangeChoice } from "../queries";
import { pageHref, siteHref } from "../routes";
import { graph } from "../ui/chart";
import { formatNumber } from "../ui/format";
import { html } from "../ui/html";
import { heroWords, noVisits, type ScreenParts } from "../ui/shell";
import { type SourceScope, sourceCard } from "../ui/source-lists";
import { pageName, share } from "../ui/words";

/** "opened once", "opened 88 times": how often the page was looked at within its visits. */
const opened = (views: number) =>
  views === 1 ? "opened once" : `opened ${formatNumber(views)} times`;

export function pageScreen(view: PageView, range: Required<RangeChoice>): ScreenParts {
  const { site, page, series, total, lists, hosts, today, marks } = view;
  const { host } = site;
  const { name, under } = pageName({ host, path: page, title: view.title });
  const words = heroWords(series, view.range, today, true);
  const scope: SourceScope = {
    host,
    hosts,
    visits: series.visits ?? 0,
    days: barVisits(series),
    range,
    page,
  };
  return {
    title: name,
    panel: {
      heading: { title: name, under, back: { href: siteHref(host, range) } },
      range: {
        range: view.range,
        today,
        since: series.since,
        href: (link) => pageHref(host, page, link),
      },
      hero: {
        label: "Visits",
        ...(series.pageViews === null || series.pageViews === 0
          ? {}
          : { note: opened(series.pageViews) }),
        visits: series.visits,
        // Its part of the site's visits, also where nothing stands to compare it with (R515).
        words:
          scope.visits === 0
            ? words
            : html`<div class="say-part">${words}<p>${share(scope.visits, total.visits ?? 0)} of the visits to ${host}</p></div>`,
      },
      graph: graph({
        range: view.range,
        today,
        series,
        usual: view.usual,
        marks,
        before: true,
        parts: true,
      }),
    },
    layout: "half",
    cards:
      scope.visits === 0
        ? [noVisits(series)]
        : [
            ...sourceCard("referrer", lists.referrer, scope),
            ...sourceCard("country", lists.country, scope),
            ...sourceCard("campaign", lists.campaign, scope),
          ],
  };
}
