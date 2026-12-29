// A site's own screen (R540): its visits and graph, where they come from, its pages and countries, its
// usual week and its notes; and a site that waits for its first visit. Text in, escaped HTML out.
import type { QueryContext, RangeChoice, SiteView } from "../queries";
import { ADD_HREF, homeHref, pagesHref, siteHref, siteSettingsHref, sitesHref } from "../routes";
import { graph } from "../ui/chart";
import { snippetBox } from "../ui/components";
import { formatDay, formatTime } from "../ui/format";
import { type Html, html } from "../ui/html";
import { firstPages } from "../ui/page-list";
import {
  heroWords,
  letter,
  notice,
  noVisits,
  plainSection,
  type RangeLink,
  roundLink,
  type ScreenParts,
} from "../ui/shell";
import { firstSourcesCard, type SourceScope } from "../ui/source-lists";
import { weekCard } from "../ui/week";
import { notesCard } from "./notes";

export interface SiteContext extends QueryContext {
  readonly range: Required<RangeChoice>;
  /** Origin the snippet loads count.js from (VIGIA_INGEST_ORIGIN). */
  readonly ingestOrigin: string;
  /** It is the one site there is (R504): its screen stands at `/`, nothing lies before it. */
  readonly solo: boolean;
}

/** How to start counting on a site that waits for its first visit (S5). */
function waitingCard({ site }: SiteView, context: SiteContext): Html {
  const { timeZone, now, ingestOrigin } = context;
  const added = `${formatDay(site.addedAt, timeZone, now)}, ${formatTime(site.addedAt, timeZone)}`;
  return plainSection(
    "code",
    html`<div class="plain"><p class="lead">Added ${added}. Paste this line into the &lt;head&gt; of every page on <span class="host">${site.host}</span>; visits show here an instant after the first hit.</p>${snippetBox(ingestOrigin)}</div>`,
  );
}

export function siteScreen(view: SiteView, context: SiteContext): ScreenParts {
  const { range, solo } = context;
  const { site, series, today, marks } = view;
  const { host } = site;
  const heading = {
    title: host,
    lead: letter(site),
    scope: { choose: sitesHref(range) },
    ...(solo ? {} : { back: { href: homeHref(range) } }),
    // On a phone the list of sites, which the name opens, ends with the way to add one.
    actions: html`${roundLink("set", `Settings of ${host}`, siteSettingsHref(host))}${solo ? roundLink("plus", "Add a site", ADD_HREF, "wide-only") : ""}`,
  };
  if (site.lastHitAt === null)
    return {
      title: host,
      panel: {
        heading,
        notice: notice({ label: "Added, not counted yet", words: "Waiting for the first visit" }),
      },
      cards: [waitingCard(view, context)],
    };
  const href = (link: RangeLink) => (solo ? homeHref(link) : siteHref(host, link));
  const scope: SourceScope = { host, hosts: view.hosts, visits: series.visits ?? 0, range };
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
      graph: graph({ range: view.range, today, series, usual: view.usual, marks, before: true }),
    },
    cards: [
      ...(scope.visits === 0
        ? [noVisits(series)]
        : [
            ...firstSourcesCard("referrer", view.lists.referrer, scope),
            firstPages(view.pages, view.range, pagesHref(host, range)),
            ...firstSourcesCard("country", view.lists.country, scope),
          ]),
      // Both say the same at every range (R540a), so they stand there also without a visit in it.
      ...weekCard(view.week),
      notesCard({ site, marks, today, range }),
    ],
  };
}
