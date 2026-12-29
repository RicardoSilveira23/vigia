// Add a site and the step after it, as pages (R502a). Text in, escaped HTML out; no I/O.
import { ADD_HREF, SETTINGS_HREF, siteHref } from "./routes";
import { snippetBox } from "./ui/components";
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

/** The hostname field; an error takes the hint's place and the field takes the focus. */
function addForm(form?: AddForm): Html {
  const error = form?.error;
  const described = error === undefined ? "host-hint" : "host-err";
  const note =
    error === undefined
      ? html`<p class="hint" id="host-hint">The site’s address without https:// or a path.</p>`
      : html`<p class="err" id="host-err">${icon("alert", "i-xs")}<span>${error}</span></p>`;
  const invalid = error === undefined ? "" : html` aria-invalid="true" autofocus`;
  const value = (form?.value ?? "").slice(0, ECHO_LIMIT);
  return html`<div class="plain"><form class="form" method="post" action="${ADD_HREF}" novalidate><div class="field"><label for="host">Hostname</label><input id="host" name="host" type="text" value="${value}" placeholder="blog.example.com" autocomplete="off" autocapitalize="none" spellcheck="false" inputmode="url" enterkeyhint="go" aria-describedby="${described}"${invalid}>${note}</div><button class="btn" type="submit">Add site</button></form></div>`;
}

/** The step after adding: the line to paste, Open site and Add another. */
function snippetStep(host: string, ingestOrigin: string): Html {
  return html`<div class="plain"><p class="lead"><strong class="host">${host}</strong> is added. Paste this line into the &lt;head&gt; of every page on it; visits show up an instant after the first hit.</p>${snippetBox(ingestOrigin)}<div class="btns"><a class="btn" href="${siteHref(host)}">Open site</a><a class="btn alt" href="${ADD_HREF}">Add another</a></div></div>`;
}

const screen = (body: Html): ScreenParts => ({
  title: "Add a site",
  panel: { heading: { title: "Add a site", back: { href: SETTINGS_HREF } } },
  cards: [plainSection("add", body)],
});

export const addScreen = (form?: AddForm): ScreenParts => screen(addForm(form));
export const addedScreen = (host: string, ingestOrigin: string): ScreenParts =>
  screen(snippetStep(host, ingestOrigin));
