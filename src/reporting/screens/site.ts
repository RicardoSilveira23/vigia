// A site's screen (F2, S3, S5): its chart, its pages, then where visitors came from and on what,
// then the snippet and Remove (R64 to R66). Complete without script (R46): "Show more", the
// snippet and Remove open in place with a checkbox or a <details>. Text in, escaped HTML out.
import type { Site } from "../../store";
import type { RangeLength } from "../dates";
import type { LastHit } from "../last-hit";
import {
  LIST_DIMENSIONS,
  type ListDimension,
  OTHER,
  type Row,
  type Series,
  type SiteView,
} from "../queries";
import { pageHref, rangeQuery, siteHref } from "../routes";
import { hero, rowPlot } from "../ui/chart";
import { cardRow, sectionHeading, snippetBox } from "../ui/components";
import { formatChange, formatDay, formatNumber, formatTime } from "../ui/format";
import { type Html, html } from "../ui/html";
import { icon } from "../ui/icons";

/** Rows a list shows before "Show more"; app.css hides the rest with :nth-child(n + 7). */
export const SHOWN_ROWS = 6;

const TITLES: Readonly<Record<ListDimension, string>> = {
  referrer: "Referrers",
  campaign: "Campaigns",
  browser: "Browsers",
  system: "Systems",
  size: "Screen sizes",
  country: "Countries",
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

const plural = (n: number, word: string) => `${formatNumber(n)} ${word}${n === 1 ? "" : "s"}`;

/** "↗ +8% · 924 more visits" against the range before (R42); none when there is nothing to compare. */
export function changeLine(series: Series): Html {
  const { visits, previousVisits, visitsChange } = series;
  if (visits === null || previousVisits === null || visitsChange === null) return html``;
  const diff = visits - previousVisits;
  const cls = visitsChange > 0 ? "up" : visitsChange < 0 ? "down" : "flat";
  const arrow = icon(visitsChange > 0 ? "rise" : visitsChange < 0 ? "fall" : "flat", "i-xs");
  const rest =
    diff === 0
      ? "as many visits as before"
      : plural(Math.abs(diff), diff > 0 ? "more visit" : "fewer visit");
  return html`<p class="chg"><b class="${cls}">${arrow}${formatChange(visitsChange)}</b> · ${rest}</p>`;
}

/** Under the total: the change, then on the phone the last hit (in the header on wide screens). */
function heroLines(screen: SiteScreen): Html {
  const { series } = screen.view;
  const last = screen.lastHit;
  // A stopped site with nothing in the range says so in place of the change, at every width (S3).
  if (series.visits === 0 && last.warn) return html`<p class="chg warn">${last.text}</p>`;
  return html`${changeLine(series)}<p class="live ph-only${last.warn ? " warn" : ""}">${last.text}</p>`;
}

/** The checkbox and its label that open a list in place; nothing when every row shows. */
function moreToggle(id: string, total: number): { box: Html; label: Html } {
  if (total <= SHOWN_ROWS) return { box: html``, label: html`` };
  return {
    box: html`<input class="more-t sr" type="checkbox" id="${id}">`,
    label: html`<label class="more" for="${id}"><span class="m-shut">Show more (${formatNumber(total - SHOWN_ROWS)})${icon("down", "i-xs")}</span><span class="m-open">Show fewer${icon("up", "i-xs")}</span></label>`,
  };
}

function pagesSection(screen: SiteScreen): Html {
  const { view, range } = screen;
  const rows = view.pages.map((page) => {
    const notes = [page.title ?? "", page.mostNewVisits ? "Most new visits" : ""].filter(
      (n) => n !== "",
    );
    return cardRow({
      href: pageHref(view.site.host, page.name, range),
      name: page.name,
      ...(notes.length === 0 ? {} : { note: notes.join(" · ") }),
      value: page.visits,
      change: page.series.visitsChange,
      hot: page.mostNewVisits,
      plot: rowPlot(page.series),
    });
  });
  const more = moreToggle("more-pages", rows.length);
  const label =
    rows.length > SHOWN_ROWS ? html`<div class="card more-card">${more.label}</div>` : "";
  return html`<section class="site-pages" aria-labelledby="sec-pages">${sectionHeading("Pages", "sec-pages")}${more.box}<div class="cards">${rows}</div>${label}</section>`;
}

/** Share bars measure each row against the largest one that is not Other. */
function shares(rows: readonly Row[]): number[] {
  const top = Math.max(1, ...rows.filter((r) => r.name !== OTHER).map((r) => r.visits));
  return rows.map((r) => Math.min(100, Math.round((r.visits / top) * 1000) / 10));
}

function panel(dimension: ListDimension, rows: readonly Row[]): Html {
  const id = `sec-${dimension}`;
  const heading = sectionHeading(TITLES[dimension], id);
  if (rows.length === 0) {
    const empty =
      dimension === "campaign"
        ? "No campaigns in this period. Links tagged with utm_campaign show here."
        : "No visits in this period.";
    return html`<section class="card panel" aria-labelledby="${id}">${heading}<p class="empty-list">${empty}</p></section>`;
  }
  const widths = shares(rows);
  const items = rows.map((row, i) => {
    const name = dimension === "country" ? countryName(row.name) : row.name;
    return html`<li class="brow"><span class="nm">${name}</span><span class="v">${formatNumber(row.visits)}</span><svg class="sh" aria-hidden="true" focusable="false"><rect class="sh-fill" width="${widths[i] ?? 0}%" height="100%"/></svg></li>`;
  });
  const more = moreToggle(`more-${dimension}`, rows.length);
  return html`<section class="card panel" aria-labelledby="${id}">${heading}${more.box}<ul class="rows">${items}</ul>${more.label}</section>`;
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
  const panels = LIST_DIMENSIONS.map((d) => panel(d, view.lists[d]));
  return html`${top}<div class="site-body">${pagesSection(screen)}<div class="panels">${panels}</div>${siteTools(screen, true)}</div>`;
}
