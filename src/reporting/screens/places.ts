// Sources and Pages (R502), over all sites or of one: the visits of what was chosen, then its lists.
// Text in, escaped HTML out.
import type { Site } from "../../store";
import { homeView, type QueryContext, type RangeChoice, type SiteView, siteView } from "../queries";
import { pagesHref, sitesHref, sourcesHref } from "../routes";
import { chart } from "../ui/chart";
import { pageList } from "../ui/page-list";
import {
  heroWords,
  letter,
  noVisits,
  type Panel,
  type RangeLink,
  type ScreenParts,
} from "../ui/shell";
import { mostRead, totalWords } from "./home";
import { siteLists } from "./site";

export interface PlaceContext extends QueryContext {
  readonly range: Required<RangeChoice>;
}

type View = "Sources" | "Pages";
const HREFS = { Sources: sourcesHref, Pages: pagesHref } as const;

/** The panel both places have; `site` is null over all sites. */
function placePanel(
  view: View,
  site: Site | null,
  context: PlaceContext,
  read: Pick<SiteView, "range" | "today" | "series"> & Partial<Pick<SiteView, "marks">>,
  words = heroWords(read.series, read.range, read.today),
): Panel {
  const { range, today, series, marks } = read;
  return {
    heading: {
      title: site?.host ?? "All sites",
      ...(site === null ? {} : { lead: letter(site) }),
      scope: { choose: sitesHref(context.range), view },
    },
    range: {
      range,
      today,
      since: series.since,
      href: (link: RangeLink) => HREFS[view](site?.host ?? null, link),
    },
    hero: {
      label: "Visits",
      visits: series.visits,
      words,
    },
    graph: chart({
      id: view.toLowerCase(),
      range,
      today,
      series,
      ...(marks === undefined ? {} : { marks }),
    }),
  };
}

/** Sources or Pages; null for a site that is gone. */
export function placeScreen(
  view: View,
  site: Site | null,
  context: PlaceContext,
): ScreenParts | null {
  const { range } = context;
  const title = `${view}, ${site?.host ?? "All sites"}`;
  if (site === null) {
    const all = homeView(context, range);
    const panel = placePanel(view, null, context, { ...all, series: all.total }, totalWords(all));
    // The lists of where visits come from are read for one site at a time as yet.
    if (view === "Sources") return { title, panel };
    const read = mostRead(all, range, { title: "Most read" });
    return { title, panel, cards: read.length === 0 ? [noVisits(all.total)] : read };
  }
  const own = siteView(context, site.id, range);
  if (own === null) return null;
  const panel = placePanel(view, site, context, own);
  if (own.pages.length === 0) return { title, panel, cards: [noVisits(own.series)] };
  const cards =
    view === "Sources"
      ? siteLists(own, range)
      : [pageList({ head: { title: "Pages" }, host: site.host, pages: own.pages, range })];
  return { title, panel, cards };
}
