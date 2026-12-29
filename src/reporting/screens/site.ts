// A site's own screen (R540): its visits and graph, where they come from, its pages and countries, its
// usual week and its notes; and a site that waits for its first visit. Text in, escaped HTML out.
import type { QueryContext, RangeChoice, SiteView } from "../queries";
import { ADD_HREF, homeHref, pagesHref, siteHref, siteSettingsHref } from "../routes";
import { graph } from "../ui/chart";
import { snippetLine } from "../ui/components";
import { type Html, html } from "../ui/html";
import { icon } from "../ui/icons";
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
import { noteDialog } from "./marks";
import { notesCard } from "./notes";

export interface SiteContext extends QueryContext {
  readonly range: Required<RangeChoice>;
  /** Origin the snippet loads count.js from (VIGIA_INGEST_ORIGIN). */
  readonly ingestOrigin: string;
  /** It is the one site there is and stands at `/` (R504), where nothing lies before it. */
  readonly solo: boolean;
}

/** What is left to do on a site that waits for its first visit (V11). */
const waitingCard = (host: string, ingestOrigin: string): Html =>
  plainSection(
    "code",
    html`<p class="told"><b>One step left.</b> Paste this code into every page of ${host}, before &lt;/head&gt;. The first visit shows here at once.</p><div><code class="code">${snippetLine(ingestOrigin)}</code><button type="button" class="main-btn" data-copy data-scripted>${icon("copy")}Copy the code</button></div>`,
    "two",
  );

export function siteScreen(view: SiteView, context: SiteContext): ScreenParts {
  const { range, solo, timeZone } = context;
  const { site, series, today, marks } = view;
  const { host } = site;
  const heading = {
    title: host,
    lead: letter(site),
    scope: {},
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
      cards: [waitingCard(host, context.ingestOrigin)],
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
    dialogs: [noteDialog({ site, today, timeZone, range })],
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
