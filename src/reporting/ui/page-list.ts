// The lists of pages, of one site or over several (R518, R541b): each row with the page's name and
// address, its visits and what changed, or in a list of what moved the change alone. A row opens the
// page's screen at the same range. Text in, escaped HTML out.
import type { Range } from "../dates";
import { OTHER, type PagesView, type SitePage } from "../queries";
import { pageHref } from "../routes";
import { formatNumber, rowFigure } from "./format";
import { type Html, html } from "./html";
import { type OpenList, openList } from "./lists";
import { type SectionHead, section } from "./shell";
import { changeOf, changeWords, pageName, rowChangeWords, sitesChangeWords } from "./words";

export interface PageListOptions {
  /** The range drawn: that of the figures and of the screens the rows lead to. */
  readonly range: Range;
  /** The list is of several sites: a root page is named by its host (R518). */
  readonly overAll?: boolean;
}

/** Words with a figure in them; where it is shortened, the spoken words have it in full (R517). */
function figured(words: (figure: (value: number) => string) => string): Html {
  const [short, full] = [words(rowFigure), words(formatNumber)];
  if (short === full) return html`${short}`;
  return html`<span aria-hidden="true">${short}</span><span class="sr">${full}</span>`;
}

/** The change of a row, in two parts where Other is of several sites (R513), or that it is new. */
function changed(row: SitePage, range: Range): Html {
  const change = changeOf(row);
  if (change === null) return html`${rowChangeWords(row, range)}`;
  if (row.newVisits === 0) return figured((figure) => changeWords(change.diff, figure));
  if (change.diff === 0 && change.before === 0) return html`new`;
  const { moved, added } = sitesChangeWords(change, row.newVisits);
  return html`${moved} ${added}`;
}

/** One row: whose page it is, then `end`. Other is no one page: it leads nowhere. */
function pageRow(row: SitePage, { range, overAll }: PageListOptions, end: Html): Html {
  const { site, name: path, title } = row;
  if (site === null)
    return html`<div class="page-row"><span class="nm"><strong>${OTHER}</strong></span>${end}</div>`;
  const { name, under } = pageName({ host: site.host, path, title }, overAll);
  return html`<a class="page-row" href="${pageHref(site.host, path, range)}"><span class="nm"><strong>${name}</strong><small>${under}</small></span>${end}</a>`;
}

/** Rows of pages, each with its visits and under them what changed. */
function visited(rows: readonly SitePage[], options: PageListOptions): Html[] {
  return rows.map((row) => {
    const visits = figured((figure) => figure(row.visits));
    const change = changed(row, options.range);
    return pageRow(
      row,
      options,
      html`<span class="count"><b>${visits}</b><small>${change}</small></span>`,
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
  readonly head: SectionHead;
  readonly width?: "two" | "full";
}

/** A list of pages that opens the rest of its rows in place. */
export function pageList({ rows, head, width, ...options }: PageList): Html {
  return section({
    part: "pages",
    ...(width === undefined ? {} : { width }),
    head,
    body: openList(visited(rows, options), OPENS),
  });
}

/** The first pages of a site, whose whole list is on a screen of its own (R540). */
export const firstPages = (rows: readonly SitePage[], range: Range, all: string): Html =>
  section({
    part: "pages",
    head: { title: "Most visited pages", all: { href: all, label: "All pages" } },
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
        pageRow(row, options, html`<b class="moved ${tone}">${changed(row, options.range)}</b>`),
      );
      return section({ part, head: { title }, body: openList(items, { id: part }) });
    });
  return lists.length === 0 ? [] : [html`<div class="moved-pages">${lists}</div>`];
}
