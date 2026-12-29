// One page of a site over time: its visits, how often it was opened, then where its visits came from
// (R413). Reads only.
import { PAIR_KINDS } from "../../store";
import { isSource, type PageView, type RangeChoice } from "../queries";
import { pageHref, siteHref, sourceHref } from "../routes";
import { dayName, graph } from "../ui/chart";
import { formatNumber } from "../ui/format";
import { lists } from "../ui/lists";
import { heroWords, noVisits, type ScreenParts } from "../ui/shell";
import { pageName } from "../ui/words";

/** "opened once", "opened 88 times": how often the page was looked at within its visits. */
const opened = (views: number) =>
  views === 1 ? "opened once" : `opened ${formatNumber(views)} times`;

export function pageScreen(view: PageView, range: Required<RangeChoice>): ScreenParts {
  const { site, page, series, listsSince, today, marks } = view;
  const { host } = site;
  const { name, under } = pageName({ host, path: page, title: view.title });
  const cards = lists(PAIR_KINDS, view.lists, {
    note: listsSince === null ? undefined : `Since ${dayName(listsSince, today)}`,
    hrefOf: (kind, source) =>
      isSource(kind, source, view.hosts) ? sourceHref(host, kind, source, range, page) : null,
  });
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
    cards: (series.visits ?? 0) === 0 ? [noVisits(series)] : cards,
  };
}
