// Overview over all sites: the total with its change and chart, then the sites and the pages read
// most. Without sites it says what to do (R506). Reads only.
import { type LastHit, siteLastHit } from "../last-hit";
import {
  type HomeView,
  homeView,
  lastWeek,
  type QueryContext,
  type RangeChoice,
  type SiteSummary,
} from "../queries";
import { ADD_HREF, homeHref, type Order, pageHref, pagesHref, siteHref } from "../routes";
import { chart, dayName } from "../ui/chart";
import { cardRow, flush, rowPlot } from "../ui/components";
import { choices, dialog, opener } from "../ui/dialog";
import { type Html, html } from "../ui/html";
import { icon } from "../ui/icons";
import {
  heroWords,
  mainLink,
  notice,
  roundLink,
  type ScreenParts,
  type SectionHead,
  section,
} from "../ui/shell";
import { changeOf } from "../ui/words";

export interface HomeContext extends QueryContext {
  readonly range: Required<RangeChoice>;
  readonly order: Order;
}

/** No sites yet: what Vigia is, and the way to add one. */
function firstRun(): ScreenParts {
  return {
    title: "Overview",
    panel: {
      heading: { title: "Overview" },
      notice: notice({
        words: "No sites yet",
        say: "Vigia counts the visits to your own sites. It takes one piece of code in each page.",
        action: mainLink("Add a site", ADD_HREF, "plus"),
      }),
    },
  };
}

/** A site never hit: its name and that it waits, no figures. */
function waitingCard(link: string, host: string): Html {
  return html`<a class="row wait" href="${link}"><span class="nm"><strong>${host}</strong><small><span class="wait-dot" aria-hidden="true"></span>Waiting for its first hit</small></span><span class="plot"></span><span class="v"></span><span class="c"></span></a>`;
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

/** The most read pages of all sites, each with its site; nothing without visits. */
export function mostRead(
  { mostRead: rows }: HomeView,
  range: Required<RangeChoice>,
  head: SectionHead,
): Html[] {
  if (rows.length === 0) return [];
  const changes = rows.map(({ series }) => ({ change: series.visitsChange }));
  const cards = rows.map(({ site, page, series }) =>
    cardRow({
      href: pageHref(site.host, page, range),
      name: page,
      note: site.host,
      value: series.visits,
      change: series.visitsChange,
      plot: rowPlot(series, range.length),
    }),
  );
  return [
    section({
      part: "pages",
      width: "full",
      head,
      body: html`<div class="cards${flush(changes)}">${cards}</div>`,
    }),
  ];
}

/** The words of the total's change; the visits of sites without one are said apart (R513). */
export function totalWords({ sites, total, range, today }: HomeView): Html {
  const added = sites
    .filter(({ series }) => changeOf(series) === null)
    .reduce((sum, { series }) => sum + (series.visits ?? 0), 0);
  return heroWords(total, range, today, added);
}

/** The sites in the order asked for (R521), those that wait for a first visit last. */
function ordered({ sites }: HomeView, order: Order): SiteSummary[] {
  const size = ({ series }: SiteSummary) => Math.abs(changeOf(series)?.diff ?? -1);
  const has = ({ series }: SiteSummary) => (changeOf(series) === null ? 0 : 1);
  const by: Readonly<Record<Order, (a: SiteSummary, b: SiteSummary) => number>> = {
    most: () => 0,
    change: (a, b) => has(b) - has(a) || size(b) - size(a),
    name: (a, b) => a.site.host.localeCompare(b.site.host),
  };
  const waits = ({ site }: SiteSummary) => (site.lastHitAt === null ? 1 : 0);
  return [...sites].sort((a, b) => waits(a) - waits(b) || by[order](a, b));
}

const ORDERS: Readonly<Record<Order, string>> = {
  most: "Most visits",
  change: "Biggest change",
  name: "Name",
};

const orderButton = (order: Order): Html =>
  opener("order", `Order: ${ORDERS[order]}`, "round", icon("sort"));

/** The orders to choose from, each the same screen in that order (R521). */
const orderDialog = (order: Order, range: Required<RangeChoice>): Html =>
  dialog({
    name: "order",
    title: "Order of the sites",
    body: choices(
      (Object.keys(ORDERS) as Order[]).map((one) => ({
        href: homeHref(range, one),
        name: ORDERS[one],
        chosen: one === order,
        ...(one === order ? { end: icon("check") } : {}),
      })),
    ),
  });

/** Overview over all sites: first run without sites, else the figure, the sites and what is read. */
export function homeScreen(context: HomeContext): ScreenParts {
  const { range, order } = context;
  const view = homeView(context, range);
  if (view.sites.length === 0) return firstRun();
  const { total, today } = view;
  const rows = ordered(view, order).map((summary) => listed(summary, context));
  const changes = rows.some((row) => row.change !== null);
  const sorts = rows.length > 1;
  return {
    title: "All sites",
    ...(sorts ? { dialogs: [orderDialog(order, range)] } : {}),
    panel: {
      heading: {
        title: "All sites",
        scope: {},
        actions: html`${roundLink("plus", "Add a site", ADD_HREF, "wide-only")}${sorts ? orderButton(order) : ""}`,
      },
      range: {
        range: view.range,
        today,
        since: total.since,
        href: (link) => homeHref(link, order),
      },
      hero: {
        label: "Visits",
        visits: total.visits,
        words: totalWords(view),
      },
      graph: chart({ id: "home", range: view.range, today, series: total }),
    },
    cards: [
      section({
        part: "sites",
        width: "full",
        head: { title: "Sites" },
        body: html`<div class="cards${flush(rows)}">${rows.map((row) => siteCard(row, view, changes, context))}</div>`,
      }),
      ...mostRead(view, range, {
        title: "Most read",
        all: { href: pagesHref(null, range), label: "All pages" },
      }),
    ],
  };
}
