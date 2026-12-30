// Sources and Pages (R502), over all sites or of one: their figure and graph, then their lists. Text
// in, escaped HTML out.
import type { Site } from "../../store";
import {
  barVisits,
  type ChangedRow,
  type PagesView,
  pagesView,
  type QueryContext,
  type RangeChoice,
  sourcesView,
} from "../queries";
import { pagesHref, type Scope, sourcesHref } from "../routes";
import { graph } from "../ui/chart";
import { html } from "../ui/html";
import { movedPages, pageList } from "../ui/page-list";
import {
  type Heading,
  type Hero,
  heroWords,
  letter,
  noVisits,
  type RangeControl,
  type ScreenParts,
} from "../ui/shell";
import { changeOfRow, devicesCard, type SourceScope, sourceCard } from "../ui/source-lists";
import { pageName, share } from "../ui/words";

export interface PlaceContext extends QueryContext {
  readonly range: Required<RangeChoice>;
}

const titleOf = (view: string, site: Site | null) => `${view}, ${site?.host ?? "All sites"}`;

const headingOf = (view: string, site: Site | null): Heading => ({
  title: site?.host ?? "All sites",
  ...(site === null ? {} : { lead: letter(site) }),
  scope: { view },
});

/** The range of a place: its steps keep the site. */
const rangeOf = (
  { today, range, total }: Pick<PagesView, "today" | "range" | "total">,
  site: Site | null,
  hrefOf: (host: Scope, choice: RangeChoice) => string,
): RangeControl => ({
  range,
  today,
  since: total.since,
  href: (link) => hrefOf(site?.host ?? null, link),
});

/** "55% of all"; nothing without a visit. */
export const partOf = (visits: number | null, all: number | null) =>
  visits === null || all === null || all === 0 ? {} : { note: `${share(visits, all)} of all` };

/** Sources: the visits that came from somewhere, then where all of them came from. */
export function sourcesScreen(site: Site | null, context: PlaceContext): ScreenParts | null {
  const view = sourcesView(context, site?.id ?? null, context.range);
  if (view === null) return null;
  const { total, referred, fresh, range, today, marks, hosts, lists } = view;
  const scope: SourceScope = {
    host: site?.host ?? null,
    hosts,
    visits: total.visits ?? 0,
    days: barVisits(total),
    range: context.range,
  };
  const whole = { from: range.from, to: range.to, since: total.since };
  const change = (row: ChangedRow) => changeOfRow(row, whole);
  return {
    title: titleOf("Sources", site),
    panel: {
      heading: headingOf("Sources", site),
      range: rangeOf(view, site, sourcesHref),
      hero: {
        label: "Visits from links and searches",
        ...partOf(referred.visits, total.visits),
        visits: referred.visits,
        words: heroWords(referred, range, today, true, fresh),
      },
      graph: graph({ range, today, series: referred, whole: total, marks, before: true }),
    },
    cards:
      scope.visits === 0
        ? [noVisits(total)]
        : [
            ...sourceCard("referrer", lists.referrer, scope, {
              title: "Where all visits come from",
              change,
            }),
            ...sourceCard("country", lists.country, scope, { change }),
            ...devicesCard(lists),
            ...sourceCard("campaign", lists.campaign, scope, { change }),
          ],
  };
}

/** The most visited page, or all visits where no page was visited. */
function pagesHero({ top, total, range, today }: PagesView): Hero {
  if (top === null)
    return { label: "Visits", visits: total.visits, words: heroWords(total, range, today) };
  const { site, page, title, series } = top;
  // Here a root page is "Home page" whatever its title: its host stands under it.
  const { name, under } = pageName({
    host: site.host,
    path: page,
    title: page === "/" ? null : title,
  });
  return {
    label: "Most visited page",
    ...partOf(series.visits, total.visits),
    visits: series.visits,
    words: html`<p class="say"><b>${name}</b><br>${under}</p>`,
  };
}

/** Pages: the most visited one, then all of them and those whose visits rose and fell most. */
export function pagesScreen(site: Site | null, context: PlaceContext): ScreenParts | null {
  const view = pagesView(context, site?.id ?? null, context.range);
  if (view === null) return null;
  const { total, top, range, today, marks, pages } = view;
  const options = { range, since: total.since, overAll: site === null };
  return {
    title: titleOf("Pages", site),
    panel: {
      heading: headingOf("Pages", site),
      range: rangeOf(view, site, pagesHref),
      hero: pagesHero(view),
      graph: graph(
        top === null
          ? { range, today, series: total, marks }
          : { range, today, series: top.series, whole: total, marks },
      ),
    },
    cards:
      (total.visits ?? 0) === 0
        ? [noVisits(total)]
        : [
            pageList({
              rows: pages,
              head: { title: "Most visited pages" },
              width: "two",
              ...options,
            }),
            ...movedPages(view, options),
          ],
  };
}
