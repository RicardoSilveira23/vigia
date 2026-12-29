// One source of a site over time (R414, P2): the hero with the visits it brought and their change,
// then the pages it led to. Nothing else. Text in, escaped HTML out.
import type { PairKind } from "../../store";
import type { RangeChoice, SourceView } from "../queries";
import { pageHref, siteHref, sourceHref } from "../routes";
import { dayName, hero } from "../ui/chart";
import { comparedLine, sectionHeading } from "../ui/components";
import { type Html, html } from "../ui/html";
import { pageList } from "../ui/page-list";
import { countryName } from "../ui/panels";

const KINDS: Readonly<Record<PairKind, string>> = {
  referrer: "Referrer",
  campaign: "Campaign",
  country: "Country",
};

/** The source as it is shown: a country by its name. */
export const sourceName = ({ kind, name }: SourceView) =>
  kind === "country" ? countryName(name) : name;

/** The source's title block: its name, then what it is and its site under it. */
export function sourceHeading(view: SourceView): Html {
  return html`<div class="pt"><h1>${sourceName(view)}</h1><small>${KINDS[view.kind]} · ${view.site.host}</small></div>`;
}

/** The back arrow: the page whose lists led here, or the site, at the same range. */
export function sourceBack(view: SourceView, from: string | null, range: RangeChoice) {
  const { host } = view.site;
  return from === null
    ? { href: siteHref(host, range), label: `Back to ${host}` }
    : { href: pageHref(host, from, range), label: `Back to ${from}` };
}

export function sourceBody(
  view: SourceView,
  from: string | null,
  range: Required<RangeChoice>,
): Html {
  const { site, kind, name, series, today } = view;
  const top = hero({
    range: view.range,
    today,
    series,
    usual: view.usual,
    before: true,
    marks: view.marks,
    href: (link) => sourceHref(site.host, kind, name, link, from),
    lines: comparedLine(series, view.range, today),
  });
  // A country is where the readers were: it leads nobody anywhere.
  const heading = kind === "country" ? "Pages" : "Pages it led to";
  const note = view.pagesSince === null ? undefined : `Since ${dayName(view.pagesSince, today)}`;
  const pages =
    view.pages.length === 0
      ? html`<section class="site-pages" aria-labelledby="sec-pages"><div class="list-h flush">${sectionHeading(heading, "sec-pages", note)}</div><p class="card empty-list solo">No pages in this period</p></section>`
      : pageList({ heading, note, host: site.host, pages: view.pages, range });
  return html`${top}<div class="site-body">${pages}</div>`;
}
