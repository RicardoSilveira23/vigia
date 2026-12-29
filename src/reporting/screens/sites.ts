// The list of sites to choose from: the sheet that the name in the heading opens on a phone, and the
// same list as a page (R502). Text in, escaped HTML out.
import type { SiteVisits } from "../queries";
import { ADD_HREF } from "../routes";
import { type Choice, choices, dialog } from "../ui/dialog";
import { formatNumber, rowFigure } from "../ui/format";
import { type Html, html } from "../ui/html";
import { icon, MARK } from "../ui/icons";
import { letter, plainSection, type ScreenParts } from "../ui/shell";

const TITLE = "Sites";

export interface SiteList {
  readonly sites: readonly SiteVisits[];
  /** The site chosen; null over all sites, undefined where nothing is chosen. */
  readonly host?: string | null;
  /** Where a choice leads: the place and the range are kept (R503). */
  readonly to: (host: string | null) => string;
}

/** A row's visits; one that is shortened can be read in full (I5). */
function figure(visits: number | null): Html {
  if (visits === null) return html`<em>–</em>`;
  const [short, full] = [rowFigure(visits), formatNumber(visits)];
  return html`<em${short === full ? "" : html` title="${full}"`}>${short}</em>`;
}

function siteList({ sites, host, to }: SiteList): Html {
  const total = sites.reduce((sum, { visits }) => sum + (visits ?? 0), 0);
  const all: Choice = {
    href: to(null),
    name: "All sites",
    lead: html`<span class="tile">${MARK}</span>`,
    end: figure(total),
    chosen: host === null,
    root: true,
  };
  const rows = sites.map(
    ({ site, visits }): Choice => ({
      href: to(site.host),
      name: site.host,
      lead: letter(site),
      end: site.lastHitAt === null ? html`<em>waiting</em>` : figure(visits),
      chosen: site.host === host,
      root: true,
    }),
  );
  const add: Choice = {
    href: ADD_HREF,
    name: "Add a site",
    lead: html`<span class="tile">${icon("plus")}</span>`,
  };
  return choices([...(sites.length < 2 ? [] : [all]), ...rows, add]);
}

export const sitesDialog = (list: SiteList): Html =>
  dialog({ name: "sites", title: TITLE, body: siteList(list) });

export const sitesScreen = (list: SiteList): ScreenParts => ({
  title: TITLE,
  panel: { heading: { title: TITLE, back: { href: list.to(null) } } },
  cards: [plainSection("sites", siteList(list))],
});
