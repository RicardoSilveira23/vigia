// The list of pages on a site's and on a source's screen (F2, P2): each a card with its title, plot,
// visits and change, opening the page's screen at the same range. Text in, escaped HTML out.
import { OTHER, type PageRow, type RangeChoice } from "../queries";
import { pageHref } from "../routes";
import { cardRow, flush, rowPlot } from "./components";
import { type Html, html } from "./html";
import { moreToggle } from "./lists";
import { type SectionHead, section } from "./shell";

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
