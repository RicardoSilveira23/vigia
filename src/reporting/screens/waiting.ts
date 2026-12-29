// What waits for its first visit (V11): the code to paste, in place of figures there are not, for one site
// or for all of them. The open screen asks for the visit and shows it when it comes (R546). Text in,
// escaped HTML out; no I/O.
import type { Site } from "../../store";
import type { RangeChoice } from "../queries";
import { homeHref, removeHref, siteHref, siteSettingsHref } from "../routes";
import { snippetBox } from "../ui/components";
import { type Html, html } from "../ui/html";
import { icon } from "../ui/icons";
import {
  type Heading,
  letter,
  notice,
  plainSection,
  roundLink,
  type ScreenParts,
  section,
} from "../ui/shell";
import { WAITS } from "../ui/words";
import { removeDialog, siteRow, sitesCard } from "./settings";

export interface WaitingContext {
  readonly range: Required<RangeChoice>;
  /** Origin the snippet loads count.js from (VIGIA_INGEST_ORIGIN). */
  readonly ingestOrigin: string;
}

/** The step that is left, beside a second card. `where` says of which site, over all of them nothing. */
const waiting = (heading: Heading, where: Html | string, origin: string, card: Html) =>
  ({
    panel: {
      heading,
      notice: notice({ label: "Added, not counted yet", words: "Waiting for the first visit" }),
    },
    layout: "set",
    cards: [
      plainSection(
        "code",
        html`<p class="told"><b>One step left.</b> Paste this code into every page${where}, before &lt;/head&gt;. The first visit shows here at once.</p>${snippetBox(origin)}`,
        "two",
      ),
      card,
    ],
  }) satisfies Partial<ScreenParts>;

/** The screen of a waiting site: its Overview, or the same under Sources and Pages, named by `view`. */
export function waitingScreen(
  site: Site,
  { range, ingestOrigin }: WaitingContext,
  view?: string,
): ScreenParts {
  const { host } = site;
  const heading: Heading = {
    title: host,
    lead: letter(site),
    ...(view === undefined
      ? {
          scope: {},
          back: { href: homeHref(range) },
          actions: roundLink("set", `Settings of ${host}`, siteSettingsHref(host)),
        }
      : { scope: { view } }),
  };
  const remove = section({
    part: "remove",
    head: { title: "Changed your mind?" },
    body: html`<a class="main-btn bad" href="${removeHref(host)}">${icon("trash")}Remove this site</a>`,
  });
  return {
    title: view === undefined ? host : `${view}, ${host}`,
    ...waiting(heading, html` of ${host}`, ingestOrigin, remove),
    dialogs: [removeDialog(site)],
  };
}

/** The same over all sites while none was visited (R524), with the list of them. */
export function allWaitingScreen(
  sites: readonly Site[],
  { range, ingestOrigin }: WaitingContext,
  view?: string,
): ScreenParts {
  const title = "All sites";
  const rows = sites.map((site) => siteRow(site, siteHref(site.host, range), WAITS));
  return {
    title: view === undefined ? title : `${view}, ${title}`,
    ...waiting(
      { title, scope: view === undefined ? {} : { view } },
      "",
      ingestOrigin,
      sitesCard(rows),
    ),
  };
}
