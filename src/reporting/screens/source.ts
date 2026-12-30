// One source over time: the visits a referrer, a campaign or a country brought to a site and the pages
// it led to (R414), or to all sites and the sites it led to (R502). Text in, escaped HTML out.
import type { PairKind } from "../../store";
import {
  type AllSourceView,
  barVisits,
  DIRECT,
  type RangeChoice,
  type SourceView,
} from "../queries";
import { pageHref, siteHref, sourceHref, sourcesHref } from "../routes";
import { graph } from "../ui/chart";
import { flag } from "../ui/flag";
import { barRow, openList } from "../ui/lists";
import { pageList } from "../ui/page-list";
import {
  type Heading,
  type Hero,
  heroWords,
  letter,
  noVisits,
  type ScreenParts,
  section,
} from "../ui/shell";
import { changeOfRow, sourceName } from "../ui/source-lists";
import { partOf } from "./places";

type Source = Pick<SourceView, "kind" | "name">;
/** What the list of pages a source led to is called. */
const PAGES = { title: "Pages visited" };

/** What the figure of a source counts. */
function visitsFrom(kind: PairKind, name: string): string {
  if (kind === "campaign") return "Visits from this campaign";
  if (kind === "referrer" && name === DIRECT) return "Visits with no known link";
  if (kind === "country" && name === "Unknown") return "Visits from an unknown country";
  return `Visits from ${sourceName(kind, name)}`;
}

const headingOf = ({ kind, name }: Source, under: string, back: string): Heading => ({
  title: sourceName(kind, name),
  under,
  ...(kind === "country" ? { lead: flag(name) } : {}),
  back: { href: back },
});

/** The visits of a source and their part of all. */
const figureOf = ({ kind, name, series, total }: SourceView | AllSourceView) =>
  ({
    label: visitsFrom(kind, name),
    ...partOf(series.visits, total.visits),
    visits: series.visits,
  }) satisfies Partial<Hero>;

/** One source of a site; `from` is the page whose lists led here, where Back leads. */
export function sourceScreen(
  view: SourceView,
  from: string | null,
  range: Required<RangeChoice>,
): ScreenParts {
  const { site, kind, name, series, total, today, marks, pages } = view;
  const { host } = site;
  const back = from === null ? siteHref(host, range) : pageHref(host, from, range);
  return {
    title: sourceName(kind, name),
    panel: {
      heading: headingOf(view, host, back),
      range: {
        range: view.range,
        today,
        since: series.since,
        href: (link) => sourceHref(host, kind, name, link, from),
      },
      hero: { ...figureOf(view), words: heroWords(series, view.range, today, true) },
      graph: graph({
        range: view.range,
        today,
        series,
        whole: total,
        marks,
        before: true,
        parts: true,
      }),
    },
    cards:
      (series.visits ?? 0) === 0
        ? [noVisits(series)]
        : pages.length === 0
          ? []
          : [
              pageList({
                rows: pages,
                head: PAGES,
                width: "full",
                range: view.range,
                since: series.since,
              }),
            ],
  };
}

/** One source over all sites: the sites it led to, each opening the source there, and the pages. */
export function sourceOverAllScreen(
  view: AllSourceView,
  range: Required<RangeChoice>,
): ScreenParts {
  const { kind, name, series, today, sites, pages } = view;
  const whole = series.visits ?? 0;
  const fresh = sites.flatMap(({ site, comparedVisits, since }) =>
    comparedVisits === null && since !== null ? [{ host: site.host, since }] : [],
  );
  const rows = sites.map((row) => ({
    name: row.site.host,
    row: barRow({
      href: sourceHref(row.site.host, kind, name, range),
      lead: letter(row.site),
      name: row.site.host,
      change: changeOfRow(row, { from: view.range.from, to: view.range.to, since: series.since }),
      visits: row.visits,
      whole,
      days: row.days,
    }),
  }));
  const list = section({
    part: "sites",
    head: { title: "Sites visited", daily: true },
    body: openList(rows, { id: "sites", whole: barVisits(series) }),
  });
  return {
    title: sourceName(kind, name),
    panel: {
      heading: headingOf(view, "All sites", sourcesHref(null, range)),
      range: {
        range: view.range,
        today,
        since: series.since,
        href: (link) => sourceHref(null, kind, name, link),
      },
      hero: { ...figureOf(view), words: heroWords(series, view.range, today, true, fresh) },
      graph: graph({
        range: view.range,
        today,
        series,
        whole: view.total,
        before: true,
        parts: true,
      }),
    },
    layout: "half",
    cards:
      sites.length === 0
        ? [noVisits(series)]
        : [
            list,
            ...(pages.length === 0
              ? []
              : [
                  pageList({
                    rows: pages,
                    head: PAGES,
                    range: view.range,
                    since: series.since,
                    overAll: true,
                  }),
                ]),
          ],
  };
}
