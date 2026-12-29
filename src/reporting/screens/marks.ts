// The notes of a site (R420, R421, R424): the list of them, each with Remove, and the form that adds
// one, on a page of its own. Text in, escaped HTML out; no I/O.
import { MAX_MARK_TEXT, MAX_MARKS, type MarkErrors } from "../../ingest/marks";
import type { Mark, Site } from "../../store";
import { addedDay } from "../dates";
import type { RangeChoice } from "../queries";
import { marksHref, siteHref, unmarkHref } from "../routes";
import { dayName } from "../ui/chart";
import { type Html, html } from "../ui/html";
import { icon } from "../ui/icons";
import { letter, plainSection, type ScreenParts, section } from "../ui/shell";

/** What the form shows again after a refusal: what was typed and why it was refused (R421). */
export interface MarkForm {
  readonly day: string;
  readonly text: string;
  readonly errors: MarkErrors;
}

/** The longest typed text shown again in the field. */
const ECHO_LIMIT = 300;

export interface Notes {
  readonly site: Site;
  /** Newest first. */
  readonly marks: readonly Mark[];
  readonly today: string;
  readonly range: RangeChoice;
}

export interface NoteForm extends Pick<Notes, "site" | "today" | "range"> {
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
      return `A site holds at most ${MAX_MARKS} marked days. Remove one to mark another.`;
  }
}

const textError = (error: NonNullable<MarkErrors["text"]>) =>
  error === "empty" ? "Say what happened." : `Use at most ${MAX_MARK_TEXT} characters.`;

/** One form for the whole list: the button pressed names its day. */
function markList({ site, marks, today, range }: Notes): Html {
  if (marks.length === 0) return html`<p class="empty-list">No notes yet</p>`;
  const rows = marks.map(
    ({ day, text }) =>
      html`<li id="mark-${day}"><span class="nd">${dayName(day, today)}</span><span class="nt"><bdi>${text}</bdi></span><button type="submit" class="lnk warn" name="day" value="${day}" aria-label="Remove ${text}, ${dayName(day, today)}">Remove</button></li>`,
  );
  return html`<form id="marks-list" method="post" action="${unmarkHref(site.host, range)}"><ul class="notes">${rows}</ul></form>`;
}

/** The day and the text; the first field with an error takes the focus. */
function markForm({ site, today, timeZone, range, form }: NoteForm): Html {
  const first = addedDay(site.addedAt, timeZone);
  const { day, text } = form?.errors ?? {};
  const field = (id: string, error: string | null, focus: boolean) => ({
    attributes:
      error === null
        ? ""
        : html` aria-invalid="true" aria-describedby="${id}-err"${focus ? html` autofocus` : ""}`,
    note:
      error === null
        ? ""
        : html`<p class="err" id="${id}-err">${icon("alert", "i-xs")}<span>${error}</span></p>`,
  });
  const dayField = field("mark-day", day === undefined ? null : dayError(day, first, today), true);
  const textField = field(
    "mark-text",
    text === undefined ? null : textError(text),
    day === undefined,
  );
  return html`<form class="nform" id="mark-form" method="post" action="${marksHref(site.host, range)}" novalidate><div class="field"><label for="mark-day">Day</label><input id="mark-day" name="day" type="date" value="${form?.day.slice(0, ECHO_LIMIT) ?? today}" min="${first}" max="${today}"${dayField.attributes}></div>${dayField.note}<div class="field"><label for="mark-text">What happened</label><input id="mark-text" name="text" type="text" dir="auto" value="${form?.text.slice(0, ECHO_LIMIT) ?? ""}" placeholder="New post published" autocomplete="off" enterkeyhint="done"${textField.attributes}></div>${textField.note}<button class="btn" type="submit">Add the note</button></form>`;
}

/** The notes of a site, and the way to add one. */
export const notesSection = (notes: Notes): Html =>
  section({
    part: "notes",
    width: "full",
    head: {
      title: "Notes",
      side: html`<a class="quiet-btn" href="${marksHref(notes.site.host, notes.range)}">${icon("plus")}Add a note</a>`,
    },
    body: markList(notes),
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
