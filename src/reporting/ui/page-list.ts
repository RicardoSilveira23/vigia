// The lists of pages: on a site's and on a source's screen (F2, P2), each row with its title, plot,
// visits and change; and over several sites, each named with its site. A row opens the page's screen
// at the same range. Text in, escaped HTML out.
import { changePercent } from "../dates";
import { type ChangedRow, OTHER, type PageRow, type RangeChoice, type SitePage } from "../queries";
import { pageHref } from "../routes";
import { cardRow, flush, rowPlot } from "./components";
import { type Html, html } from "./html";
import { moreToggle } from "./lists";
import { type SectionHead, section } from "./shell";
import { changeOf, pageName } from "./words";

export interface PageList {
  readonly head: SectionHead;
  readonly host: string;
  readonly pages: readonly PageRow[];
  readonly range: Required<RangeChoice>;
}

export function pageList({ head, host, pages, range }: PageList): Html {
  const rows = pages.map((page) => {
    const notes = [page.title ?? "", page.mostNewVisits ? "Most new visits" : ""].filter(
      (n) => n !== "",
    );
    return cardRow({
      // Other folds many pages into one row: it leads to no page's screen.
      href: page.name === OTHER ? null : pageHref(host, page.name, range),
      name: page.name,
      ...(notes.length === 0 ? {} : { note: notes.join(" · ") }),
      value: page.visits,
      change: page.series?.visitsChange ?? null,
      hot: page.mostNewVisits,
      ...(page.series === null ? {} : { plot: rowPlot(page.series, range.length) }),
    });
  });
  const changes = pages.map((page) => ({ change: page.series?.visitsChange ?? null }));
  return section({
    part: "pages",
    width: "full",
    head,
    body: html`<div class="cards${flush(changes)}">${rows}</div>${moreToggle("more-pages", rows.length)}`,
  });
}

/** The change of a row in whole percent, as its series has it; null without one. */
export function rowPercent(row: ChangedRow): number | null {
  const change = changeOf(row);
  return change && changePercent(change.before + change.diff, change.before);
}

export interface RankedPages {
  /** The stable name of the section. */
  readonly part: string;
  readonly head: SectionHead;
  readonly rows: readonly SitePage[];
  readonly range: Required<RangeChoice>;
}

/** Pages that may be of several sites, in the order they come. */
export function rankedPages({ part, head, rows, range }: RankedPages): Html {
  const cards = rows.map((row) => {
    const { site, name: path, title } = row;
    // Other folds many pages into one row: it leads to no page's screen.
    const named = site === null ? null : pageName({ host: site.host, path, title }, true);
    return cardRow({
      href: site === null ? null : pageHref(site.host, path, range),
      name: named?.name ?? path,
      ...(named === null ? {} : { note: named.under }),
      value: row.visits,
      change: rowPercent(row),
    });
  });
  const changes = rows.map((row) => ({ change: rowPercent(row) }));
  return section({
    part,
    width: "full",
    head,
    body: html`<div class="cards${flush(changes)}">${cards}</div>${moreToggle(`more-${part}`, cards.length)}`,
  });
}
