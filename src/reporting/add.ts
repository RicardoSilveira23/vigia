// Add a site and the step after it: the sheet, and the same as pages (R502a). Text in, escaped HTML
// out; no I/O.
import type { Site } from "../store";
import { ADD_HREF, SETTINGS_HREF, siteHref, snippetHref } from "./routes";
import { snippetBox } from "./ui/components";
import { dialog } from "./ui/dialog";
import { type Html, html } from "./ui/html";
import { icon } from "./ui/icons";
import { plainSection, type ScreenParts } from "./ui/shell";

/** What the form shows again after a refused name: the text typed and why it was refused. */
export interface AddForm {
  readonly value: string;
  readonly error: string;
}

/** The longest typed text shown again in the field. */
const ECHO_LIMIT = 300;
const TITLE = "Add a site";

/** The address field; the reason of a refusal stands under it and the field takes the focus. */
function addForm(form?: AddForm): Html {
  const invalid = form === undefined ? "" : html` aria-invalid="true" autofocus`;
  const value = (form?.value ?? "").slice(0, ECHO_LIMIT);
  return html`<form class="ask" id="add-form" method="post" action="${ADD_HREF}" data-to="${snippetHref("")}" novalidate><div class="address">${icon("globe")}<input id="host" name="host" type="text" value="${value}" placeholder="your-site.com" autocomplete="off" autocapitalize="none" spellcheck="false" inputmode="url" enterkeyhint="go" aria-label="Address of the site" aria-describedby="host-err" data-focus="always"${invalid}></div><p class="err" id="host-err" role="alert">${form?.error ?? ""}</p><button class="main-btn" type="submit">Add site</button></form>`;
}

/**
 * The step after adding: the code to paste, and that the site waits for its first visit. The script asks
 * the address named there for it, and says when it came (R546).
 */
function codeStep({ host, lastHitAt }: Site, ingestOrigin: string): Html {
  const waits =
    lastHitAt === null
      ? html`<p class="live" role="status" data-waits="${siteHref(host)}">Waiting for the first visit</p>`
      : "";
  return html`<p class="told"><b>One step left.</b> Paste this code into every page, before &lt;/head&gt;.</p><div>${snippetBox(ingestOrigin)}</div>${waits}`;
}

const screen = (title: string, body: Html): ScreenParts => ({
  title,
  panel: { heading: { title, back: { href: SETTINGS_HREF } } },
  cards: [plainSection("add", body)],
});

export const addDialog = (): Html =>
  dialog({ name: "add", title: TITLE, body: addForm(), page: ADD_HREF });
export const addScreen = (form?: AddForm): ScreenParts => screen(TITLE, addForm(form));
/** The script takes its title and its card into the sheet the site was added in. */
export const addedScreen = (site: Site, ingestOrigin: string): ScreenParts =>
  screen(`${site.host} is added`, codeStep(site, ingestOrigin));
