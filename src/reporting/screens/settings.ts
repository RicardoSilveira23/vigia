// Settings, the settings of one site and the question before a removal, in a sheet and as a page
// (R502). Text in, escaped HTML out.
import type { Site } from "../../store";
import type { QueryContext, RangeChoice } from "../queries";
import { ADD_HREF, homeHref, removeHref, SETTINGS_HREF, siteSettingsHref } from "../routes";
import { snippetBox } from "../ui/components";
import { dialog } from "../ui/dialog";
import { formatDay, formatTime, sameDay } from "../ui/format";
import { type Html, html } from "../ui/html";
import { icon } from "../ui/icons";
import { letter, plainSection, type ScreenParts, section } from "../ui/shell";
import { noteDialog, notesSection } from "./marks";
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

/** A row that opens the settings of a site. */
function siteRow(site: Site, href: string, note: string, end: Html): Html {
  return html`<a class="site-row" href="${href}">${letter(site)}<span class="nm"><strong>${site.host}</strong><small>${note}</small></span>${end}</a>`;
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
  const { range, timeZone } = context;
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
      notesSection({ site, marks: context.store.marks(site.id), today, range }),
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
    dialogs: [noteDialog({ site, today, timeZone, range }), removeDialog(site)],
  };
}

/** The question before a removal, saying what is lost (R50, R547). */
const removeForm = ({ host }: Site): Html =>
  html`<p class="told">Vigia deletes every visit it counted here. It cannot be undone.</p><form class="ask" id="remove-form" method="post" action="${removeHref(host)}" data-said="${host} removed" data-to="${homeHref()}"><p class="err" role="alert"></p><div class="two-btns"><a class="main-btn quiet" data-back href="${siteSettingsHref(host)}">Keep it</a><button class="main-btn bad" type="submit">Remove</button></div></form>`;

const removeTitle = ({ host }: Site) => `Remove ${host}?`;

const removeDialog = (site: Site): Html =>
  dialog({
    name: "remove",
    title: removeTitle(site),
    body: removeForm(site),
    page: removeHref(site.host),
  });

export function removeScreen(site: Site): ScreenParts {
  return {
    title: `Remove ${site.host}`,
    panel: {
      heading: {
        title: removeTitle(site),
        lead: letter(site),
        back: { href: siteSettingsHref(site.host) },
      },
    },
    cards: [plainSection("remove", removeForm(site))],
  };
}
