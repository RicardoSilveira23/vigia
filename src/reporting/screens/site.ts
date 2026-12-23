// A site's screen (F2, S3, S5): its chart, its pages, then the lists that have rows, most useful first,
// then the snippet and Remove (R64 to R66). Complete without script (R46): "Show more", the
// snippet and Remove open in place with a checkbox or a <details>. Text in, escaped HTML out.
import type { Site } from "../../store";
import type { RangeLength } from "../dates";
import type { LastHit } from "../last-hit";
import { LIST_DIMENSIONS, type ListDimension, OTHER, type Row, type SiteView } from "../queries";
import { pageHref, rangeQuery, siteHref } from "../routes";
import { hero } from "../ui/chart";
import {
  cardRow,
  changeLine,
  flush,
  listHeading,
  rowPlot,
  sectionHeading,
  snippetBox,
} from "../ui/components";
import { formatDay, formatNumber, formatTime } from "../ui/format";
import { type Html, html } from "../ui/html";
import { icon } from "../ui/icons";

/** Rows a list shows before "Show more"; app.css hides the rest with :nth-child(n + 7). */
export const SHOWN_ROWS = 6;

const TITLES: Readonly<Record<ListDimension, string>> = {
  referrer: "Referrers",
  campaign: "Campaigns",
  country: "Countries",
  size: "Screen sizes",
  browser: "Browsers",
  system: "Systems",
};

const REGIONS = new Intl.DisplayNames(["en"], { type: "region", fallback: "code" });

/** A country's name from its two-letter code; anything else as it is. */
export function countryName(code: string): string {
  if (!/^[A-Z]{2}$/.test(code)) return code;
  try {
    return REGIONS.of(code) ?? code;
  } catch {
    return code;
  }
}

/** The site's name in the header, opening the list of every site at the same range (R65). */
export function sitePicker(sites: readonly Site[], host: string, range: SiteRange): Html {
  const items = sites.map(
    (s) =>
      html`<a href="${siteHref(s.host, range)}"${s.host === host ? html` aria-current="page"` : ""}>${s.host}</a>`,
  );
  return html`<details class="pick" data-pick><summary aria-label="${host}, switch site"><h1>${host}</h1>${icon("down", "i-xs")}</summary><nav class="pick-list card" aria-label="Sites">${items}</nav></details>`;
}

export interface SiteRange {
  readonly length: RangeLength;
  readonly back: number;
}

export interface SiteScreen {
  readonly view: SiteView;
  readonly lastHit: LastHit;
  readonly range: SiteRange;
  readonly timeZone: string;
  readonly now: number;
  /** Origin the snippet loads count.js from (VIGIA_INGEST_ORIGIN). */
  readonly ingestOrigin: string;
}

/** Where Remove posts; the range rides along so Home opens at it. */
export function removeHref(host: string, range: SiteRange): string {
  return `/sites/${encodeURIComponent(host)}/remove${rangeQuery(range)}`;
}

/** The host a Remove post names, or null when the path is not one. */
export function removePath(pathname: string): string | null {
  const m = /^\/sites\/([^/]+)\/remove$/.exec(pathname);
  if (m === null) return null;
  try {
    return decodeURIComponent(m[1] ?? "");
  } catch {
    return null;
  }
}

/** Under the total: the change, then on the phone the last hit (in the header on wide screens). */
function heroLines(screen: SiteScreen): Html {
  const { series, range, today } = screen.view;
  const last = screen.lastHit;
  // A stopped site with nothing in the range says so in place of the change, at every width (S3).
  if (series.visits === 0 && last.warn) return html`<p class="chg warn" data-last>${last.text}</p>`;
  return html`${changeLine(series, range, today)}<p class="live ph-only${last.warn ? " warn" : ""}">${last.text}</p>`;
}

/**
 * The control that opens a list in place: a checkbox inside its label, so focusing it never
 * scrolls; app.css hides the rows past the sixth while it is unchecked. Nothing when all show, or
 * when only one would be hidden: the control takes the room of that row.
 */
function moreToggle(id: string, total: number): Html {
  if (total <= SHOWN_ROWS + 1) return html``;
  return html`<label class="more"><input class="more-t sr" type="checkbox" id="${id}"><span class="m-shut">Show more (${formatNumber(total - SHOWN_ROWS)})${icon("down", "i-xs")}</span><span class="m-open">Show fewer${icon("up", "i-xs")}</span></label>`;
}

function pagesSection(screen: SiteScreen): Html {
  const { view, range } = screen;
  const rows = view.pages.map((page) => {
    const notes = [page.title ?? "", page.mostNewVisits ? "Most new visits" : ""].filter(
      (n) => n !== "",
    );
    return cardRow({
      // Other folds many pages into one row: it leads to no page's screen.
      href: page.name === OTHER ? null : pageHref(view.site.host, page.name, range),
      name: page.name,
      ...(notes.length === 0 ? {} : { note: notes.join(" · ") }),
      value: page.visits,
      change: page.series?.visitsChange ?? null,
      hot: page.mostNewVisits,
      ...(page.series === null ? {} : { plot: rowPlot(page.series, range.length) }),
    });
  });
  const changes = view.pages.map((page) => ({ change: page.series?.visitsChange ?? null }));
  const more =
    rows.length > SHOWN_ROWS + 1
      ? html`<div class="card more-card">${moreToggle("more-pages", rows.length)}</div>`
      : "";
  return html`<section class="site-pages" aria-labelledby="sec-pages">${listHeading("Pages", changes, "sec-pages")}<div class="cards${flush(changes)}">${rows}</div>${more}</section>`;
}

/** Share bars measure each row against the largest one that is not Other. */
function shares(rows: readonly Row[]): number[] {
  const top = Math.max(1, ...rows.filter((r) => r.name !== OTHER).map((r) => r.visits));
  return rows.map((r) => Math.min(100, Math.round((r.visits / top) * 1000) / 10));
}

/**
 * One list of the site's screen: a card with its heading, rows and share bars. A folded one is a
 * row on the phone, its heading with the entry that leads, and opens in place with a checkbox over
 * that row; on wide screens it is a card like the others.
 */
export function panel(dimension: ListDimension, rows: readonly Row[], folded = false): Html {
  const id = `sec-${dimension}`;
  const heading = sectionHeading(TITLES[dimension], id);
  const widths = shares(rows);
  const nameOf = (row: Row) => (dimension === "country" ? countryName(row.name) : row.name);
  const items = rows.map((row, i) => {
    const name = nameOf(row);
    return html`<li class="brow"><span class="nm">${name}</span><span class="v">${formatNumber(row.visits)}</span><svg class="sh" aria-hidden="true" focusable="false"><rect class="sh-fill" width="${widths[i] ?? 0}%" height="100%"/></svg></li>`;
  });
  const more = moreToggle(`more-${dimension}`, rows.length);
  const first = rows[0];
  if (folded && first !== undefined) {
    const head = html`<div class="fold-h"><input class="fold-t" type="checkbox" id="fold-${dimension}" aria-labelledby="${id}"><span class="fold-n">${heading}<small>${nameOf(first)} leads</small></span><span class="v">${formatNumber(first.visits)}</span>${icon("down", "i-xs")}</div>`;
    return html`<section class="card panel fold" aria-labelledby="${id}">${head}<ul class="rows">${items}</ul>${more}</section>`;
  }
  return html`<section class="card panel" aria-labelledby="${id}">${heading}<ul class="rows">${items}</ul>${more}</section>`;
}

/** Snippet and Remove (R66): each opens in place; one at a time. */
function siteTools(screen: SiteScreen, withSnippet: boolean): Html {
  const { site } = screen.view;
  const snippet = withSnippet
    ? html`<details class="tool" name="site-tools"><summary class="sbrow"><span class="sbt"><strong class="sbt-n">Snippet</strong><small class="sbt-d">The line that counts visits on this site</small></span><span class="lnk"><span class="t-shut">Show</span><span class="t-open">Hide</span></span></summary><div class="sbbody">${snippetBox(screen.ingestOrigin)}</div></details>`
    : "";
  // R50: asks once, saying what is lost, then posts.
  const remove = html`<details class="tool rm" name="site-tools"><summary class="sbrow"><span class="sbt t-shut"><strong class="sbt-n">Remove site</strong><small class="sbt-d">Stops counting and deletes its counts</small></span><span class="sbt t-open"><strong class="sbt-n">Remove ${site.host}?</strong><small class="sbt-d">Its counts are deleted and its hits are dropped from then on.</small></span><span class="lnk warn t-shut">Remove</span></summary><form class="sbbody btns" method="post" action="${removeHref(site.host, screen.range)}"><button class="btn danger" type="submit">Remove</button><a class="btn alt" href="${siteHref(site.host, screen.range)}" data-keep>Keep it</a></form></details>`;
  return html`<section class="card tools" aria-label="This site">${snippet}${remove}</section>`;
}

/** A site never hit yet (S5): how to start counting, then Remove. */
function waitingBody(screen: SiteScreen): Html {
  const { site } = screen.view;
  const added = `${formatDay(site.addedAt, screen.timeZone, screen.now)}, ${formatTime(site.addedAt, screen.timeZone)}`;
  return html`<div class="plain site-wait"><p class="lead"><strong>Waiting for the first hit.</strong> Added ${added}. Paste this line into the &lt;head&gt; of every page on <span class="host">${site.host}</span>; visits show here an instant after the first hit.</p>${snippetBox(screen.ingestOrigin)}${siteTools(screen, false)}</div>`;
}

/** The body of a site's screen under its header. */
export function siteBody(screen: SiteScreen): Html {
  const { view } = screen;
  if (view.site.lastHitAt === null) return waitingBody(screen);
  const top = hero({
    id: "site",
    range: view.range,
    today: view.today,
    series: view.series,
    href: (link) => siteHref(view.site.host, link),
    lines: heroLines(screen),
  });
  if (view.pages.length === 0) {
    return html`${top}<div class="site-body"><p class="card empty-list solo">No visits in this period, so there are no pages, sources or visitors to list.</p>${siteTools(screen, true)}</div>`;
  }
  // Most useful first; a list with nothing in it is left out.
  // The first stays open on the phone; the rest are rows there, in one card, that open in place.
  const [lead, ...rest] = LIST_DIMENSIONS.filter((d) => view.lists[d].length > 0);
  const panels = html`${lead === undefined ? "" : panel(lead, view.lists[lead])}${rest.length === 0 ? "" : html`<div class="folds">${rest.map((d) => panel(d, view.lists[d], true))}</div>`}`;
  return html`${top}<div class="site-body">${pagesSection(screen)}<div class="panels">${panels}</div>${siteTools(screen, true)}</div>`;
}
