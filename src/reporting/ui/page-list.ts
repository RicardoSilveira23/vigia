// The lists of pages, of one site or over several (R518, R541b): each row with the page's name and
// address, its visits and what changed, or in a list of what moved the change alone. A row opens the
// page's screen at the same range. Text in, escaped HTML out.
import type { Range } from "../dates";
import { OTHER, type PagesView, packBars, type SitePage } from "../queries";
import { pageHref } from "../routes";
import { formatNumber, rowFigure } from "./format";
import { type Html, html } from "./html";
import { type NamedRow, type OpenList, openList, spoken } from "./lists";
import { type SectionHead, section } from "./shell";
import { firstDay, pageName, rowWords, type Whole } from "./words";

export interface PageListOptions {
  /** The range drawn: that of the figures and of the screens the rows lead to. */
  readonly range: Range;
  /** The list is of several sites: a root page is named by its host (R518). */
  readonly overAll?: boolean;
}

/** The change of a row, or that it is new, as shown and as spoken. */
const changed = (row: SitePage, whole: Whole): Html =>
  spoken(rowWords(row, whole), rowWords(row, whole, formatNumber));

/**
 * What the rows of a list are part of. The pages of a source are counted since a later day than the
 * source itself, so the list goes by its own rows (R512).
 */
const wholeOf = (rows: readonly SitePage[], { from, to }: Range): Whole => ({
  from,
  to,
  since: firstDay(rows),
});

/**
 * One row: whose page it is, then `end`. Other is no one page: it leads nowhere. With `days` the script
 * writes a day that is read in place of `end` (R531).
 */
function pageRow(
  row: SitePage,
  { range, overAll }: PageListOptions,
  end: Html,
  days: Html | "" = "",
): NamedRow {
  const { site, name: path, title } = row;
  if (site === null) {
    const other = html`<div class="page-row"${days}><span class="nm"><strong>${OTHER}</strong></span>${end}</div>`;
    return { name: OTHER, row: other };
  }
  const { name, under } = pageName({ host: site.host, path, title }, overAll);
  return {
    name: site.host + path,
    row: html`<a class="page-row" href="${pageHref(site.host, path, range)}"${days}><span class="nm"><strong>${name}</strong><small>${under}</small></span>${end}</a>`,
  };
}

/** Rows of pages, each with its visits and under them what changed. */
function visited(rows: readonly SitePage[], options: PageListOptions): NamedRow[] {
  const whole = wholeOf(rows, options.range);
  return rows.map((row) => {
    const visits = spoken(rowFigure(row.visits), formatNumber(row.visits));
    const change = changed(row, whole);
    return pageRow(
      row,
      options,
      html`<span class="count"><b>${visits}</b><small>${change}</small></span>`,
      html` data-days="${packBars(row.days)}"`,
    );
  });
}

/**
 * The card of pages of a wide Overview, without its heading: the 12 rows of `HomeView.topPages` in
 * two columns, or the first 6 in one where the card is narrow.
 */
export const topPageRows = (rows: readonly SitePage[], range: Range): Html =>
  html`<div class="page-columns">${openList(visited(rows, { range, overAll: true }), { id: "pages", first: rows.length })}</div>`;

/** How many pages stand there at first, and what the button for the others says (R541c). */
const OPENS: OpenList = {
  id: "pages",
  first: { narrow: 8, wide: 10 },
  words: (left) => `Show ${left} more pages`,
};

export interface PageList extends PageListOptions {
  readonly rows: readonly SitePage[];
  readonly head: Pick<SectionHead, "title">;
  readonly width?: "two" | "full";
}

/** A list of pages that opens the rest of its rows in place. */
export function pageList({ rows, head, width, ...options }: PageList): Html {
  return section({
    part: "pages",
    ...(width === undefined ? {} : { width }),
    head: { ...head, daily: true },
    body: openList(visited(rows, options), OPENS),
  });
}

/** The first pages of a site, whose whole list is on a screen of its own (R540). */
export const firstPages = (rows: readonly SitePage[], range: Range, all: string): Html =>
  section({
    part: "pages",
    head: { title: "Most visited pages", all: { href: all, label: "All pages" }, daily: true },
    body: openList(visited(rows.slice(0, 6), { range }), { id: "pages" }),
  });

/**
 * The pages whose visits rose and those whose visits fell most, each list left out when it is empty
 * (R541b). Their lines are about the change, so it stands in the place of the figure, in colour.
 */
export function movedPages(
  { rose, fell }: Pick<PagesView, "rose" | "fell">,
  options: PageListOptions,
): Html[] {
  const lists = (
    [
      ["rose", "More visits than before", rose, "up"],
      ["fell", "Fewer visits than before", fell, "down"],
    ] as const
  )
    .filter(([, , rows]) => rows.length > 0)
    .map(([part, title, rows, tone]) => {
      const items = rows.map((row) =>
        pageRow(
          row,
          options,
          html`<b class="moved ${tone}">${changed(row, wholeOf(rows, options.range))}</b>`,
        ),
      );
      return section({ part, head: { title }, body: openList(items, { id: part }) });
    });
  return lists.length === 0 ? [] : [html`<div class="moved-pages">${lists}</div>`];
}
