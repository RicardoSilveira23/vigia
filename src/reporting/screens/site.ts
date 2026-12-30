// A site's own screen (R540): its visits and graph, where they come from, its pages and countries, its
// usual week and its notes. Text in, escaped HTML out.
import { barVisits, type QueryContext, type RangeChoice, type SiteView } from "../queries";
import { ADD_HREF, homeHref, pagesHref, siteHref, siteSettingsHref } from "../routes";
import { graph } from "../ui/chart";
import { html } from "../ui/html";
import { firstPages } from "../ui/page-list";
import {
  heroWords,
  letter,
  noVisits,
  type RangeLink,
  roundLink,
  type ScreenParts,
} from "../ui/shell";
import { firstSourcesCard, type SourceScope } from "../ui/source-lists";
import { weekCard } from "../ui/week";
import { noteDialog } from "./marks";
import { notesCard } from "./notes";

export interface SiteContext extends QueryContext {
  readonly range: Required<RangeChoice>;
  /** It is the one site there is and stands at `/` (R504). */
  readonly solo: boolean;
}

export function siteScreen(view: SiteView, context: SiteContext): ScreenParts {
  const { range, solo, timeZone } = context;
  const { site, series, today, marks } = view;
  const { host } = site;
  const heading = {
    title: host,
    lead: letter(site),
    scope: {},
    // On a phone the list of sites, which the name opens, ends with the way to add one.
    actions: html`${roundLink("set", `Settings of ${host}`, siteSettingsHref(host))}${solo ? roundLink("plus", "Add a site", ADD_HREF, "wide-only") : ""}`,
  };
  const href = (link: RangeLink) => (solo ? homeHref(link) : siteHref(host, link));
  const scope: SourceScope = {
    host,
    hosts: view.hosts,
    visits: series.visits ?? 0,
    days: barVisits(series),
    range,
  };
  return {
    title: host,
    panel: {
      heading,
      range: { range: view.range, today, since: series.since, href },
      hero: {
        label: "Visits",
        visits: series.visits,
        words: heroWords(series, view.range, today, true),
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
    dialogs: [noteDialog({ site, today, timeZone, range })],
    cards: [
      ...(scope.visits === 0
        ? [noVisits(series)]
        : [
            ...firstSourcesCard("referrer", view.lists.referrer, scope),
            firstPages(
              view.pages,
              { range: view.range, since: series.since },
              pagesHref(host, range),
            ),
            ...firstSourcesCard("country", view.lists.country, scope),
          ]),
      // Both say the same at every range (R540a), so they stand there also without a visit in it.
      ...weekCard(view.week),
      notesCard({ site, marks, today, range }, "two"),
    ],
  };
}
