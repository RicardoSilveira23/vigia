// Settings, the settings of one site, the question before a removal and the list of sites as a page
// (R502). Text in, escaped HTML out.
import type { Site } from "../../store";
import { homeView, type QueryContext, type RangeChoice } from "../queries";
import {
  ADD_HREF,
  homeHref,
  removeHref,
  SETTINGS_HREF,
  siteHref,
  siteSettingsHref,
} from "../routes";
import { snippetBox } from "../ui/components";
import { formatDay, formatTime, rowFigure, sameDay } from "../ui/format";
import { type Html, html } from "../ui/html";
import { icon } from "../ui/icons";
import { letter, plainSection, type ScreenParts, section } from "../ui/shell";
import { notesSection } from "./marks";
import { type NotificationsRow, notificationsRow } from "./notifications";

export interface SettingsContext extends QueryContext, NotificationsRow {
  readonly range: Required<RangeChoice>;
  /** Origin the snippet loads count.js from (VIGIA_INGEST_ORIGIN). */
  readonly ingestOrigin: string;
}

/** When a site was last visited: the time today, else the day (R548). */
function lastVisit({ lastHitAt }: Site, { now, timeZone }: SettingsContext): string {
  if (lastHitAt === null) return "Waiting for its first visit";
  const when = sameDay(lastHitAt, now, timeZone)
    ? formatTime(lastHitAt, timeZone)
    : formatDay(lastHitAt, timeZone, now);
  return `Last visit ${when}`;
}

/** A row that opens something about a site; `root` when it starts a new way through the screens. */
function siteRow(site: Site, href: string, note: string, end: Html, root = false): Html {
  return html`<a class="site-row"${root ? html` data-root` : ""} href="${href}">${letter(site)}<span class="nm"><strong>${site.host}</strong><small>${note}</small></span>${end}</a>`;
}

const addLink = html`<a class="quiet-btn" href="${ADD_HREF}">${icon("plus")}Add</a>`;

const byName = (sites: readonly Site[]) => [...sites].sort((a, b) => a.host.localeCompare(b.host));

/** The theme button of 2.3; it needs the script, so without one it does not show (R506). */
const themeSection = section({
  part: "theme",
  scripted: true,
  head: {
    title: "Light or dark",
    side: html`<button type="button" class="tbtn" data-theme-flip aria-label="Switch theme">${icon("moon", "to-dark")}${icon("sun", "to-light")}</button>`,
  },
  body: html``,
});

export function settingsScreen(context: SettingsContext): ScreenParts {
  const sites = byName(context.store.sites());
  const rows = sites.map((site) =>
    siteRow(site, siteSettingsHref(site.host), lastVisit(site, context), icon("right")),
  );
  return {
    title: "Settings",
    panel: { heading: { title: "Settings" } },
    layout: "set",
    cards: [
      section({
        part: "sites",
        head: { title: "Sites", side: addLink },
        body: rows.length === 0 ? html`<p class="empty-list">No sites yet</p>` : html`${rows}`,
      }),
      // Before the first site there is nothing to send (R451).
      ...(rows.length === 0 ? [] : [notificationsRow(context)]),
      themeSection,
    ],
  };
}

export function siteSettingsScreen(
  site: Site,
  today: string,
  context: SettingsContext,
): ScreenParts {
  const { host } = site;
  return {
    title: `Settings of ${host}`,
    panel: {
      heading: {
        title: "Settings",
        under: host,
        lead: letter(site),
        back: { href: SETTINGS_HREF },
      },
    },
    layout: "half",
    cards: [
      notesSection({ site, marks: context.store.marks(site.id), today, range: context.range }),
      section({
        part: "code",
        head: { title: "Code" },
        body: html`<p class="help">The line that counts visits, in the &lt;head&gt; of every page of this site.</p>${snippetBox(context.ingestOrigin)}`,
      }),
      section({
        part: "remove",
        head: { title: "Remove" },
        body: html`<p class="help">Stops counting and deletes its counts.</p><a class="btn danger" href="${removeHref(host)}">Remove this site</a>`,
      }),
    ],
  };
}

/** R50: asks once, saying what is lost, then posts. */
export function removeScreen(site: Site): ScreenParts {
  const { host } = site;
  return {
    title: `Remove ${host}`,
    panel: {
      heading: {
        title: `Remove ${host}?`,
        lead: letter(site),
        back: { href: siteSettingsHref(host) },
      },
    },
    cards: [
      plainSection(
        "remove",
        html`<p class="help">Its counts are deleted and its hits are dropped from then on.</p><form class="btns" method="post" action="${removeHref(host)}"><button class="btn danger" type="submit">Remove</button><a class="btn alt" data-back href="${siteSettingsHref(host)}">Keep it</a></form>`,
      ),
    ],
  };
}

/** Every site with its visits: what the name in the heading opens on a phone. */
export function sitesScreen(context: SettingsContext): ScreenParts {
  const { range } = context;
  const view = homeView(context, range);
  const figure = (visits: number | null) =>
    html`<span class="v">${visits === null ? "" : rowFigure(visits)}</span>`;
  const rows = view.sites.map(({ site, series }) =>
    siteRow(
      site,
      siteHref(site.host, range),
      lastVisit(site, context),
      figure(site.lastHitAt === null ? null : series.visits),
      true,
    ),
  );
  const all =
    view.sites.length < 2
      ? ""
      : html`<a class="site-row" data-root href="${homeHref(range)}"><span class="nm"><strong>All sites</strong></span>${figure(view.total.visits)}</a>`;
  return {
    title: "Sites",
    panel: { heading: { title: "Sites", back: { href: homeHref(range) } } },
    cards: [
      section({
        part: "sites",
        width: "full",
        head: { title: "Choose a site", side: addLink },
        body: html`${all}${rows}`,
      }),
    ],
  };
}
