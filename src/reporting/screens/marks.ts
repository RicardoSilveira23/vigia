// The form that adds a note to a site (R420, R421), in a sheet and as a page. Text in, escaped HTML out;
// no I/O.
import { MAX_MARK_TEXT, MAX_MARKS, type MarkErrors } from "../../ingest/marks";
import type { Site } from "../../store";
import { addedDay } from "../dates";
import type { RangeChoice } from "../queries";
import { marksHref, siteHref, unmarkHref } from "../routes";
import { dayName } from "../ui/chart";
import { dialog } from "../ui/dialog";
import { type Html, html } from "../ui/html";
import { letter, plainSection, type ScreenParts } from "../ui/shell";

/** What the form shows again after a refusal: what was typed and why it was refused (R421). */
export interface MarkForm {
  readonly day: string;
  readonly text: string;
  readonly errors: MarkErrors;
}

/** The longest typed text shown again in the field. */
const ECHO_LIMIT = 300;

export interface NoteForm {
  readonly site: Site;
  readonly today: string;
  readonly range: RangeChoice;
  readonly timeZone: string;
  readonly form?: MarkForm;
}

function dayError(error: NonNullable<MarkErrors["day"]>, first: string, today: string): string {
  switch (error) {
    case "missing":
      return "Pick a day.";
    case "before":
      return `Counting began on ${dayName(first, today)}. Pick that day or a later one.`;
    case "after":
      return `Today is ${dayName(today, today)}. Pick today or an earlier day.`;
    case "taken":
      return "That day already has a note.";
    case "full":
      return `A site holds at most ${MAX_MARKS} notes. Remove one to add another.`;
  }
}

const textError = (error: NonNullable<MarkErrors["text"]>) =>
  error === "empty" ? "Say what happened." : `Use at most ${MAX_MARK_TEXT} characters.`;

/** What happened and the day; the first field with an error takes the focus. */
function markForm({ site, today, timeZone, range, form }: NoteForm): Html {
  const first = addedDay(site.addedAt, timeZone);
  const { day, text } = form?.errors ?? {};
  const wrong = (id: string, on: boolean, focus: boolean) =>
    on
      ? html` aria-invalid="true" aria-describedby="${id}-err"${focus ? html` autofocus` : ""}`
      : "";
  const reason = (id: string, words: string) =>
    html`<p class="err" id="${id}-err" role="alert">${words}</p>`;
  const textReason = text === undefined ? "" : reason("mark-text", textError(text));
  // The room for the last reason is always there: a refusal does not move the button.
  const dayReason = reason("mark-day", day === undefined ? "" : dayError(day, first, today));
  return html`<form class="ask" id="mark-form" method="post" action="${marksHref(site.host, range)}" data-said="Note added on {day}" data-undo="${unmarkHref(site.host, range)}" data-to="${siteHref(site.host, range)}" novalidate><label for="mark-text">What happened</label><input id="mark-text" name="text" type="text" dir="auto" value="${form?.text.slice(0, ECHO_LIMIT) ?? ""}" placeholder="For example: new post published" autocomplete="off" enterkeyhint="done" data-focus${wrong("mark-text", text !== undefined, true)}>${textReason}<label for="mark-day">Day</label><input id="mark-day" name="day" type="date" value="${form?.day.slice(0, ECHO_LIMIT) ?? today}" min="${first}" max="${today}"${wrong("mark-day", day !== undefined, text === undefined)}>${dayReason}<button class="main-btn" type="submit">Add note</button></form>`;
}

/** The sheet that adds a note, on every screen with the list of them. */
export const noteDialog = (options: NoteForm): Html =>
  dialog({
    name: "note",
    title: "Add a note",
    body: markForm(options),
    page: marksHref(options.site.host, options.range),
  });

/** The form of a note as a page (R502a). */
export function noteScreen(options: NoteForm): ScreenParts {
  const { site, range } = options;
  return {
    title: "Add a note",
    panel: {
      heading: {
        title: "Add a note",
        under: site.host,
        lead: letter(site),
        back: { href: siteHref(site.host, range) },
      },
    },
    cards: [plainSection("note", markForm(options))],
  };
}
