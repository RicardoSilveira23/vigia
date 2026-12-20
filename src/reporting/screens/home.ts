// Home: all sites at a glance (F1). The total over every site with its change and chart, then one
// card per site; first run (S1) says what to do. Reads only.
import { siteLastHit } from "../last-hit";
import { homeView, type QueryContext, type RangeChoice, type SiteSummary } from "../queries";
import { ADD_HREF, homeHref, siteHref } from "../routes";
import { hero, type RangeLink } from "../ui/chart";
import { cardRow, changeLine, rowPlot } from "../ui/components";
import { type Html, html } from "../ui/html";
import { icon } from "../ui/icons";

export interface HomeContext extends QueryContext {
  readonly range: Required<RangeChoice>;
}

const href = (link: RangeLink) => homeHref(link);

/** S1: no sites yet. What to do, and the way to Add site. */
function firstRun(): Html {
  return html`<div class="first"><p class="lead"><strong>Nothing counted yet.</strong> Add a site’s hostname, paste one line into its pages, and visits show here an instant after the first hit.</p><a class="btn" href="${ADD_HREF}">${icon("plus")}Add site</a></div>`;
}

/** A site never hit (S5 on Home): its name and that it waits, no figures. */
function waitingCard(link: string, host: string): Html {
  return html`<a class="card row wait" href="${link}"><span class="nm"><strong>${host}</strong><small><span class="wait-dot" aria-hidden="true"></span>Waiting for its first hit</small></span><span class="plot"></span><span class="v"></span><span class="c"></span></a>`;
}

function siteCard(summary: SiteSummary, context: HomeContext): Html {
  const { site, series } = summary;
  const link = siteHref(site.host, context.range);
  if (site.lastHitAt === null) return waitingCard(link, site.host);
  // A stopped site (S3) names when it stopped, in the warning colour, and shows no change at 0.
  const last = siteLastHit(site, context.now, context.timeZone);
  const stopped = last.warn;
  const hot = summary.mostNewVisits && !stopped;
  const note = stopped ? last.text : hot ? "Most new visits" : null;
  return cardRow({
    href: link,
    name: site.host,
    ...(note === null ? {} : { note }),
    warn: stopped,
    value: series.visits,
    change: stopped && (series.visits ?? 0) === 0 ? null : series.visitsChange,
    hot,
    plot: rowPlot(series, context.range.length),
  });
}

/** The body of Home: first run without sites, else the hero and a card per site. */
export function homeBody(context: HomeContext): Html {
  const view = homeView(context, context.range);
  if (view.sites.length === 0) return firstRun();
  const top = hero({
    id: "home",
    range: view.range,
    today: view.today,
    series: view.total,
    href,
    lines: changeLine(view.total),
  });
  // Sites never hit have no figure to sort by: they come last, by name (S3).
  const ordered = [
    ...view.sites.filter((s) => s.site.lastHitAt !== null),
    ...view.sites.filter((s) => s.site.lastHitAt === null),
  ];
  const cards = ordered.map((summary) => siteCard(summary, context));
  return html`${top}<nav class="cards" aria-label="Sites">${cards}</nav>`;
}
