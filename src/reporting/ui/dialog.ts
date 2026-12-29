// A sheet over the screen it is part of (R506, R507): a list to choose from, or a form. From below on
// a phone, in the middle when wide. Text in, escaped HTML out.
//
// A list opens without the script as well, by the browser's own popover. A form is then the page its
// link leads to, which holds the same form: a popover does not hold the focus and goes at any press
// beside it, with what was typed. With the script both open as modal dialogs (app.js).
import { type Html, html } from "./html";
import { icon } from "./icons";

export interface Dialog {
  /** Its stable name; the id is `dialog-<name>`. */
  readonly name: string;
  readonly title: string;
  readonly body: Html;
  /** For a form: the address of its page. The script opens the sheet for every link to that page. */
  readonly page?: string;
}

export function dialog({ name, title, body, page }: Dialog): Html {
  const id = `dialog-${name}`;
  const list = page === undefined;
  const opens = list ? html` popover` : html` data-opens="${page}"`;
  const closes = list ? html` popovertarget="${id}" popovertargetaction="hide"` : "";
  return html`<dialog class="dialog" id="${id}"${opens} aria-labelledby="${id}-title"><div class="dialog-head"><h2 id="${id}-title" tabindex="-1">${title}</h2><button type="button" class="round" data-close${closes} aria-label="Close">${icon("close")}</button></div><div class="dialog-body">${body}</div></dialog>`;
}

/** The button that opens a list, also without the script. */
export const opener = (name: string, label: string, className: string, body: Html): Html =>
  html`<button type="button" class="${className}" popovertarget="dialog-${name}" aria-label="${label}">${body}</button>`;

export interface Choice {
  readonly href: string;
  readonly name: string;
  /** Before the name: a letter, the mark, or an icon. */
  readonly lead?: Html;
  /** At the end of the row. */
  readonly end?: Html;
  readonly chosen?: boolean;
  /** It starts a new way through the screens: Back does not lead here (R505). */
  readonly root?: boolean;
}

/** The rows of a list to choose from, each a link. */
export const choices = (rows: readonly Choice[]): Html =>
  html`<div class="choices">${rows.map(
    ({ href, name, lead, end, chosen, root }) =>
      html`<a class="choice"${root === true ? html` data-root` : ""} href="${href}"${chosen === true ? html` aria-current="true"` : ""}>${lead ?? ""}<span class="tt">${name}</span>${end ?? ""}</a>`,
  )}</div>`;
