// A site that waits for its first visit (V11): the code to paste, in place of figures there are not. The
// open screen asks for the visit and is then the site's own (R546). Text in, escaped HTML out; no I/O.
import type { Site } from "../../store";
import type { RangeChoice } from "../queries";
import { homeHref, removeHref, siteSettingsHref } from "../routes";
import { snippetBox } from "../ui/components";
import { html } from "../ui/html";
import { icon } from "../ui/icons";
import { letter, notice, plainSection, roundLink, type ScreenParts, section } from "../ui/shell";
import { removeDialog } from "./settings";

export interface WaitingContext {
  readonly range: Required<RangeChoice>;
  /** Origin the snippet loads count.js from (VIGIA_INGEST_ORIGIN). */
  readonly ingestOrigin: string;
  /** It is the one site there is and stands at `/` (R504), where nothing lies before it. */
  readonly solo: boolean;
}

/** The screen of a waiting site: its Overview, or the same under Sources and Pages, named by `view`. */
export function waitingScreen(
  site: Site,
  { range, ingestOrigin, solo }: WaitingContext,
  view?: string,
): ScreenParts {
  const { host } = site;
  return {
    title: view === undefined ? host : `${view}, ${host}`,
    panel: {
      heading: {
        title: host,
        lead: letter(site),
        ...(view === undefined
          ? {
              scope: {},
              ...(solo ? {} : { back: { href: homeHref(range) } }),
              actions: roundLink("set", `Settings of ${host}`, siteSettingsHref(host)),
            }
          : { scope: { view } }),
      },
      notice: notice({ label: "Added, not counted yet", words: "Waiting for the first visit" }),
    },
    layout: "set",
    cards: [
      plainSection(
        "code",
        html`<p class="told"><b>One step left.</b> Paste this code into every page of ${host}, before &lt;/head&gt;. The first visit shows here at once.</p>${snippetBox(ingestOrigin)}`,
        "two",
      ),
      section({
        part: "remove",
        head: { title: "Changed your mind?" },
        body: html`<a class="main-btn bad" href="${removeHref(host)}">${icon("trash")}Remove this site</a>`,
      }),
    ],
    dialogs: [removeDialog(site)],
  };
}
