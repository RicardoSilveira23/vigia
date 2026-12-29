// A site's own screen: its visits and chart, its pages, the lists that have rows and its notes; and
// a site that waits for its first visit. Text in, escaped HTML out.
import { PAIR_KINDS } from "../../store";
import {
  isSource,
  LIST_DIMENSIONS,
  type QueryContext,
  type RangeChoice,
  type SiteView,
} from "../queries";
import { homeHref, pagesHref, siteHref, siteSettingsHref, sourceHref } from "../routes";
import { chart } from "../ui/chart";
import { snippetBox } from "../ui/components";
import { formatDay, formatTime } from "../ui/format";
import { type Html, html } from "../ui/html";
import { lists } from "../ui/lists";
import { pageList } from "../ui/page-list";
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
import { noteDialog, notesSection } from "./marks";

export interface SiteContext extends QueryContext {
  readonly range: Required<RangeChoice>;
  /** Origin the snippet loads count.js from (VIGIA_INGEST_ORIGIN). */
  readonly ingestOrigin: string;
  /** It is the one site there is: `/` answers with this screen (R504). */
  readonly solo: boolean;
}

/** The lists of where a site's visits come from, each row leading to its source where it has one. */
export function siteLists(view: SiteView, range: Required<RangeChoice>): Html[] {
  return lists(LIST_DIMENSIONS, view.lists, {
    hrefOf: (dimension, name) => {
      const kind = PAIR_KINDS.find((k) => k === dimension);
      return kind !== undefined && isSource(kind, name, view.hosts)
        ? sourceHref(view.site.host, kind, name, range)
        : null;
    },
  });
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
  const { range, solo, timeZone } = context;
  const { site, series, today, marks } = view;
  const { host } = site;
  const heading = {
    title: host,
    lead: letter(site),
    scope: {},
    ...(solo ? {} : { back: { href: homeHref(range), waits: true } }),
    actions: roundLink("set", `Settings of ${host}`, siteSettingsHref(host)),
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
  const notes = notesSection({ site, marks, today, range });
  return {
    title: host,
    panel: {
      heading,
      range: { range: view.range, today, since: series.since, href },
      hero: {
        label: "Visits",
        visits: series.visits,
        words: heroWords(series, view.range, today),
      },
      graph: chart({ id: "site", range: view.range, today, series, marks }),
    },
    dialogs: [noteDialog({ site, today, timeZone, range })],
    cards:
      view.pages.length === 0
        ? [noVisits(series), notes]
        : [
            pageList({
              head: { title: "Pages", all: { href: pagesHref(host, range), label: "All pages" } },
              host,
              pages: view.pages,
              range,
            }),
            ...siteLists(view, range),
            notes,
          ],
  };
}
