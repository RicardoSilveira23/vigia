// One page of a site over time: its visits, how often it was opened, then where its visits came from
// (R413). Reads only.
import type { PageView, RangeChoice } from "../queries";
import { pageHref, siteHref } from "../routes";
import { graph } from "../ui/chart";
import { formatNumber } from "../ui/format";
import { heroWords, noVisits, type ScreenParts } from "../ui/shell";
import { type SourceScope, sourceCard } from "../ui/source-lists";
import { pageName } from "../ui/words";

/** "opened once", "opened 88 times": how often the page was looked at within its visits. */
const opened = (views: number) =>
  views === 1 ? "opened once" : `opened ${formatNumber(views)} times`;

export function pageScreen(view: PageView, range: Required<RangeChoice>): ScreenParts {
  const { site, page, series, lists, hosts, today, marks } = view;
  const { host } = site;
  const { name, under } = pageName({ host, path: page, title: view.title });
  const scope: SourceScope = { host, hosts, visits: series.visits ?? 0, range, page };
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
        words: heroWords(series, view.range, today, true),
      },
      graph: graph({ range: view.range, today, series, usual: view.usual, marks, before: true }),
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
