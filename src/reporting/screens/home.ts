// Home: all sites at a glance (F1). The total over every site with its change and chart, then one
// card per site and the pages read most (P10); first run (S1) says what to do. Reads only.
import { type LastHit, siteLastHit } from "../last-hit";
import {
  type HomeView,
  homeView,
  lastWeek,
  type QueryContext,
  type RangeChoice,
  type SiteSummary,
} from "../queries";
import { ADD_HREF, homeHref, pageHref, siteHref } from "../routes";
import { dayName, hero, type RangeLink } from "../ui/chart";
import { cardRow, changeLine, flush, listHeading, rowPlot } from "../ui/components";
import { type Html, html } from "../ui/html";
import { icon } from "../ui/icons";
import { notificationsRow } from "./notifications";

export interface HomeContext extends QueryContext {
  readonly range: Required<RangeChoice>;
  readonly preview: boolean;
  readonly pushContact: boolean;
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

/** A site with its last hit and the change its card shows. */
interface Listed extends SiteSummary {
  readonly last: LastHit;
  readonly change: number | null;
}

function listed(summary: SiteSummary, context: HomeContext): Listed {
  const { site, series } = summary;
  const last = siteLastHit(site, lastWeek(context, [site]), context.now, context.timeZone);
  // A stopped site (S3) shows no change at 0.
  const change = last.warn && (series.visits ?? 0) === 0 ? null : series.visitsChange;
  return { ...summary, last, change };
}

function siteCard(row: Listed, view: HomeView, changes: boolean, context: HomeContext): Html {
  const { site, series, last } = row;
  const link = siteHref(site.host, context.range);
  if (site.lastHitAt === null) return waitingCard(link, site.host);
  const { since } = series;
  // A range wholly before the site was added has no figure of it: the row says since when it counts,
  // whatever else there is to say.
  const before = series.visits === null;
  // A stopped site (S3) names when it stopped, in the warning colour. One without a change says why
  // when others show theirs: counting began inside the range (R485).
  const stopped = last.warn && !before;
  const hot = row.mostNewVisits && !stopped;
  const fresh = changes && row.change === null && since !== null && since > view.range.from;
  const note = stopped
    ? last.text
    : hot
      ? "Most new visits"
      : since !== null && (before || fresh)
        ? `Counting since ${dayName(since, view.today)}`
        : null;
  return cardRow({
    href: link,
    name: site.host,
    ...(note === null ? {} : { note }),
    warn: stopped,
    value: series.visits,
    change: row.change,
    hot,
    plot: rowPlot(series, context.range.length),
  });
}

/** The most read pages of all sites under the site cards (R487); nothing without visits. */
function mostReadList(view: HomeView, context: HomeContext): Html {
  if (view.mostRead.length === 0) return html``;
  const changes = view.mostRead.map((row) => ({ change: row.series.visitsChange }));
  const rows = view.mostRead.map(({ site, page, series }) =>
    cardRow({
      href: pageHref(site.host, page, context.range),
      name: page,
      note: site.host,
      value: series.visits,
      change: series.visitsChange,
      plot: rowPlot(series, context.range.length),
    }),
  );
  return html`${listHeading("Most read", changes)}<nav class="cards${flush(changes)}" aria-label="Most read">${rows}</nav>`;
}

/** The body of Home: first run without sites, else the hero, a card per site and the most read pages. */
export function homeBody(context: HomeContext): Html {
  const view = homeView(context, context.range);
  if (view.sites.length === 0) return firstRun();
  const top = hero({
    range: view.range,
    today: view.today,
    series: view.total,
    usual: view.usual,
    href,
    lines: changeLine(view.total, view.range, view.today),
  });
  // Sites never hit have no figure to sort by: they come last, by name (S3).
  const ordered = [
    ...view.sites.filter((s) => s.site.lastHitAt !== null),
    ...view.sites.filter((s) => s.site.lastHitAt === null),
  ].map((summary) => listed(summary, context));
  const changes = ordered.some((row) => row.change !== null);
  const cards = ordered.map((row) => siteCard(row, view, changes, context));
  return html`${top}${listHeading("Sites", ordered)}<nav class="cards${flush(ordered)}" aria-label="Sites">${cards}</nav>${mostReadList(view, context)}${notificationsRow(context)}`;
}
