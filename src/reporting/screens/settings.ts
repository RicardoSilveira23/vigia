// Settings, the settings of one site and the question before a removal, in a sheet and as a page
// (R502). Text in, escaped HTML out.
import type { Site } from "../../store";
import { type QueryContext, type RangeChoice, sitesByVisits } from "../queries";
import { ADD_HREF, homeHref, removeHref, SETTINGS_HREF, siteSettingsHref } from "../routes";
import { snippetBox } from "../ui/components";
import { dialog } from "../ui/dialog";
import { formatDay, formatTime, sameDay } from "../ui/format";
import { type Html, html } from "../ui/html";
import { icon } from "../ui/icons";
import { letter, plainSection, type ScreenParts, section } from "../ui/shell";
import { WAITS } from "../ui/words";
import { noteDialog } from "./marks";
import { notesCard } from "./notes";
import { type NotificationsOptions, notificationsSection } from "./notifications";

export interface SettingsContext extends QueryContext, NotificationsOptions {
  readonly range: Required<RangeChoice>;
  /** Origin the snippet loads count.js from (VIGIA_INGEST_ORIGIN). */
  readonly ingestOrigin: string;
}

/** When a site was last visited: the time today, else the day (R548). */
function lastVisit({ lastHitAt }: Site, { now, timeZone }: SettingsContext): string {
  if (lastHitAt === null) return WAITS;
  const when = sameDay(lastHitAt, now, timeZone)
    ? formatTime(lastHitAt, timeZone)
    : formatDay(lastHitAt, timeZone, now);
  return `Last visit ${when}`;
}

/** The sites, each with a line under its name and where it leads, and the way to add one. */
export const sitesCard = (rows: readonly Html[]): Html =>
  section({
    part: "sites",
    head: {
      title: "Sites",
      side: html`<a class="quiet-btn" href="${ADD_HREF}" aria-label="Add a site">${icon("plus")}Add</a>`,
    },
    body: rows.length === 0 ? html`<p class="empty-list">No sites yet</p>` : html`${rows}`,
  });

export const siteRow = (site: Site, href: string, note: string): Html =>
  html`<a class="item" href="${href}">${letter(site)}<span class="nm"><strong>${site.host}</strong><small>${note}</small></span>${icon("right")}</a>`;

const THEMES = [
  ["auto", "Automatic"],
  ["light", "Light"],
  ["dark", "Dark"],
] as const;

/** One of three (R544). Kept on the device, so the script marks the one chosen. */
const themeSection = section({
  part: "theme",
  scripted: true,
  head: { title: "Light or dark" },
  body: html`<div class="seg" role="radiogroup" aria-labelledby="sec-theme">${THEMES.map(
    ([theme, name]) =>
      html`<label><input class="sr" type="radio" name="theme" value="${theme}" autocomplete="off"${theme === "auto" ? html` checked` : ""}>${name}</label>`,
  )}</div>`,
});

export function settingsScreen(context: SettingsContext): ScreenParts {
  const rows = sitesByVisits(context).map((site) =>
    siteRow(site, siteSettingsHref(site.host), lastVisit(site, context)),
  );
  return {
    title: "Settings",
    panel: { heading: { title: "Settings" } },
    layout: "set",
    cards: [
      // Before the first site there is nothing to send (R451).
      html`<div class="stack" data-scripted>${themeSection}${rows.length === 0 ? "" : notificationsSection(context)}</div>`,
      sitesCard(rows),
      section({
        part: "code",
        head: { title: "Code for your sites" },
        body: html`<p class="told">Vigia counts only pages with this code. Paste it into each page, before &lt;/head&gt;. It is the same for every site.</p>${snippetBox(context.ingestOrigin, true)}`,
      }),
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
  // Before the first visit there is no graph to write a note on.
  const counted = site.lastHitAt !== null;
  const marks = counted ? context.store.marks(site.id) : [];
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
    layout: "set",
    cards: [
      ...(counted ? [notesCard({ site, marks, today, range })] : []),
      section({
        part: "code",
        head: { title: "Code for this site" },
        body: html`<p class="told">Vigia counts only pages with this code. Paste it into each page of ${host}, before &lt;/head&gt;.</p>${snippetBox(context.ingestOrigin, true)}`,
      }),
      section({
        part: "remove",
        head: { title: "Remove this site" },
        body: html`<p class="told">Vigia deletes every visit it counted here. The website itself is not touched.</p><a class="main-btn bad" href="${removeHref(host)}">${icon("trash")}Remove</a>`,
      }),
    ],
    dialogs: [
      ...(counted ? [noteDialog({ site, today, timeZone, range })] : []),
      removeDialog(site),
    ],
  };
}

/** The question before a removal, saying what is lost (R50, R547). */
const removeForm = ({ host }: Site): Html =>
  html`<p class="told">Vigia deletes every visit it counted here. It cannot be undone.</p><form class="ask" id="remove-form" method="post" action="${removeHref(host)}" data-said="${host} removed" data-to="${homeHref()}"><p class="err" role="alert"></p><div class="two-btns"><a class="main-btn quiet" data-back href="${siteSettingsHref(host)}">Keep it</a><button class="main-btn bad" type="submit">Remove</button></div></form>`;

const removeTitle = ({ host }: Site) => `Remove ${host}?`;

export const removeDialog = (site: Site): Html =>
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
