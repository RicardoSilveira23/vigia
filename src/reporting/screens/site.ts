// A site's screen (F2, S3, S5): its chart, its pages, then the lists that have rows, most useful first,
// then the snippet and Remove (R64 to R66). Complete without script (R46): "Show more", the
// snippet and Remove open in place with a checkbox or a <details>. Text in, escaped HTML out.
import { PAIR_KINDS, type Site } from "../../store";
import type { RangeLength } from "../dates";
import type { LastHit } from "../last-hit";
import { isSource, LIST_DIMENSIONS, type SiteView } from "../queries";
import { rangeQuery, siteHref, sourceHref } from "../routes";
import { hero } from "../ui/chart";
import { comparedLine, snippetBox } from "../ui/components";
import { formatDay, formatTime } from "../ui/format";
import { type Html, html } from "../ui/html";
import { icon } from "../ui/icons";
import { pageList } from "../ui/page-list";
import { panels } from "../ui/panels";
import { type MarkForm, markedDays } from "./marks";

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
  /** Marked days shown again with what was typed and its errors, after a refused POST. */
  readonly markForm?: MarkForm;
}

/** Where Remove posts; the range rides along so Home opens at it. */
export function removeHref(host: string, range: SiteRange): string {
  return `/sites/${encodeURIComponent(host)}/remove${rangeQuery(range)}`;
}

/** Under the total: the change, then on the phone the last hit (in the header on wide screens). */
function heroLines(screen: SiteScreen): Html {
  const { series, range, today } = screen.view;
  const last = screen.lastHit;
  // A stopped site with nothing in the range says so in place of the change, at every width (S3).
  if (series.visits === 0 && last.warn) return html`<p class="chg warn" data-last>${last.text}</p>`;
  return html`${comparedLine(series, range, today)}<p class="live ph-only${last.warn ? " warn" : ""}">${last.text}</p>`;
}

/**
 * Marked days, Snippet and Remove (R66): each opens in place; one at a time. A site never hit has
 * no chart to mark, and shows its snippet already.
 */
function siteTools(screen: SiteScreen, hit: boolean): Html {
  const { site, marks, today } = screen.view;
  const { timeZone, range, markForm: form } = screen;
  const marked = hit
    ? markedDays({ site, marks, today, timeZone, range, ...(form === undefined ? {} : { form }) })
    : "";
  const snippet = hit
    ? html`<details class="tool" name="site-tools"><summary class="sbrow"><span class="sbt"><strong class="sbt-n">Snippet</strong><small class="sbt-d">The line that counts visits on this site</small></span><span class="lnk"><span class="t-shut">Show</span><span class="t-open">Hide</span></span></summary><div class="sbbody">${snippetBox(screen.ingestOrigin)}</div></details>`
    : "";
  // R50: asks once, saying what is lost, then posts.
  const remove = html`<details class="tool rm" name="site-tools"><summary class="sbrow"><span class="sbt t-shut"><strong class="sbt-n">Remove site</strong><small class="sbt-d">Stops counting and deletes its counts</small></span><span class="sbt t-open"><strong class="sbt-n">Remove ${site.host}?</strong><small class="sbt-d">Its counts are deleted and its hits are dropped from then on.</small></span><span class="lnk warn t-shut">Remove</span></summary><form class="sbbody btns" method="post" action="${removeHref(site.host, screen.range)}"><button class="btn danger" type="submit">Remove</button><a class="btn alt" href="${siteHref(site.host, screen.range)}" data-keep>Keep it</a></form></details>`;
  return html`<section class="card tools" id="tools" aria-label="This site">${marked}${snippet}${remove}</section>`;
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
    range: view.range,
    today: view.today,
    series: view.series,
    usual: view.usual,
    before: true,
    marks: view.marks,
    href: (link) => siteHref(view.site.host, link),
    lines: heroLines(screen),
  });
  if (view.pages.length === 0) {
    return html`${top}<div class="site-body"><p class="card empty-list solo">No visits in this period, so there are no pages, sources or visitors to list.</p>${siteTools(screen, true)}</div>`;
  }
  const { host } = view.site;
  const pages = pageList({ heading: "Pages", host, pages: view.pages, range: screen.range });
  const lists = panels(LIST_DIMENSIONS, view.lists, {
    hrefOf: (dimension, name) => {
      const kind = PAIR_KINDS.find((k) => k === dimension);
      return kind !== undefined && isSource(kind, name, view.hosts)
        ? sourceHref(host, kind, name, screen.range)
        : null;
    },
  });
  return html`${top}<div class="site-body">${pages}${lists}${siteTools(screen, true)}</div>`;
}
