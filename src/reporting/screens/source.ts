// One source over time: the visits a referrer, a campaign or a country brought to a site and the pages
// it led to (R414), or to all sites and the sites it led to (R502). Text in, escaped HTML out.
import type { PairKind } from "../../store";
import { changePercent } from "../dates";
import type { AllSourceView, ChangedRow, RangeChoice, SourceView } from "../queries";
import { pageHref, siteHref, sourceHref, sourcesHref } from "../routes";
import { dayName, graph } from "../ui/chart";
import { cardRow, flush } from "../ui/components";
import { html } from "../ui/html";
import { countryName } from "../ui/lists";
import { pageList } from "../ui/page-list";
import { heroWords, noVisits, type ScreenParts, section } from "../ui/shell";
import { changeOf, listName } from "../ui/words";

const KINDS: Readonly<Record<PairKind, string>> = {
  referrer: "Referrer",
  campaign: "Campaign",
  country: "Country",
};

/** The source as it is shown: a country by its name. */
const sourceName = ({ kind, name }: Pick<SourceView, "kind" | "name">) =>
  kind === "country" ? countryName(name) : listName(kind, name);

/** One source of a site; `from` is the page whose lists led here, where Back leads. */
export function sourceScreen(
  view: SourceView,
  from: string | null,
  range: Required<RangeChoice>,
): ScreenParts {
  const { site, kind, name, series, today, marks, pagesSince } = view;
  const { host } = site;
  const title = sourceName(view);
  // A country is where the readers were: it leads nobody anywhere.
  const heading = kind === "country" ? "Pages" : "Pages it led to";
  const note = pagesSince === null ? undefined : `Since ${dayName(pagesSince, today)}`;
  const back = from === null ? siteHref(host, range) : pageHref(host, from, range);
  return {
    title,
    panel: {
      heading: { title, under: `${KINDS[kind]} · ${host}`, back: { href: back } },
      range: {
        range: view.range,
        today,
        since: series.since,
        href: (link) => sourceHref(host, kind, name, link, from),
      },
      hero: {
        label: "Visits",
        visits: series.visits,
        words: heroWords(series, view.range, today, true),
      },
      graph: graph({ range: view.range, today, series, usual: view.usual, marks, before: true }),
    },
    cards:
      view.pages.length > 0
        ? [
            pageList({
              rows: view.pages,
              head: { title: heading, note },
              width: "full",
              range: view.range,
            }),
          ]
        : (series.visits ?? 0) === 0
          ? [noVisits(series)]
          : [
              section({
                part: "pages",
                width: "full",
                head: { title: heading, note },
                body: html`<p class="empty-list">No pages in these days</p>`,
              }),
            ],
  };
}

/** The change of a site's row in whole percent; null without one. */
function percentOf(row: ChangedRow): number | null {
  const change = changeOf(row);
  return change && changePercent(change.before + change.diff, change.before);
}

/** One source over all sites: the sites it led to, each opening the source there, and the pages. */
export function sourceOverAllScreen(
  view: AllSourceView,
  range: Required<RangeChoice>,
): ScreenParts {
  const { kind, name, series, today, sites, pages } = view;
  const title = sourceName(view);
  const country = kind === "country";
  const changes = sites.map((row) => ({ change: percentOf(row) }));
  const rows = sites.map((row) =>
    cardRow({
      href: sourceHref(row.site.host, kind, name, range),
      name: row.site.host,
      value: row.visits,
      change: percentOf(row),
    }),
  );
  return {
    title,
    panel: {
      heading: {
        title,
        under: `${KINDS[kind]} · All sites`,
        back: { href: sourcesHref(null, range) },
      },
      range: {
        range: view.range,
        today,
        since: series.since,
        href: (link) => sourceHref(null, kind, name, link),
      },
      hero: {
        label: "Visits",
        visits: series.visits,
        words: heroWords(series, view.range, today, true),
      },
      graph: graph({ range: view.range, today, series, before: true }),
    },
    cards:
      sites.length === 0
        ? [noVisits(series)]
        : [
            section({
              part: "sites",
              width: "full",
              head: { title: country ? "Sites" : "Sites it led to" },
              body: html`<div class="cards${flush(changes)}">${rows}</div>`,
            }),
            ...(pages.length === 0
              ? []
              : [
                  pageList({
                    rows: pages,
                    head: { title: country ? "Pages" : "Pages it led to" },
                    width: "full",
                    range: view.range,
                    overAll: true,
                  }),
                ]),
          ],
  };
}
