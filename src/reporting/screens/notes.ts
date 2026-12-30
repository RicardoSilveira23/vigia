// The notes of a site as a card (R424, R540): each with its day and Remove, and the way to add one. Text
// in, escaped HTML out; no I/O.
import type { Mark, Site } from "../../store";
import type { RangeChoice } from "../queries";
import { marksHref, siteHref, unmarkHref } from "../routes";
import { longDay } from "../ui/format";
import { type Html, html } from "../ui/html";
import { icon } from "../ui/icons";
import { type NamedRow, openList } from "../ui/lists";
import { section } from "../ui/shell";

export interface Notes {
  readonly site: Site;
  /** Newest first. */
  readonly marks: readonly Mark[];
  readonly today: string;
  readonly range: RangeChoice;
}

/** A note is written in any language: its text stands in a `bdi`. */
function noteRow({ day, text }: Mark, today: string): NamedRow {
  const name = longDay(day, today);
  const row = html`<div class="note-row"><span class="note-tile">${icon("note")}</span><span class="note-text"><b><bdi>${text}</bdi></b><small>${name}</small></span><button type="submit" name="day" value="${day}" aria-label="Remove ${text}, ${name}">${icon("trash")}</button></div>`;
  return { name: day, row };
}

/**
 * One form for the whole list: the button pressed names its day. The script takes the text that Undo
 * puts back from the `bdi` of the button's row.
 */
function noteList({ site, marks, today, range }: Notes): Html {
  if (marks.length === 0)
    return html`<p class="empty-list">Mark a launch or a post, and it shows on the graph above that day.</p>`;
  const rows = marks.map((mark) => noteRow(mark, today));
  return html`<form id="marks-list" method="post" action="${unmarkHref(site.host, range)}" data-said="Note removed" data-undo="${marksHref(site.host, range)}" data-to="${siteHref(site.host, range)}">${openList(rows, { id: "notes" })}</form>`;
}

/** The card: two columns wide on the site's screen, one in its settings. */
export const notesCard = (notes: Notes, width?: "two"): Html =>
  section({
    part: "notes",
    ...(width === undefined ? {} : { width }),
    head: {
      title: "Notes on the graph",
      side: html`<a class="quiet-btn" href="${marksHref(notes.site.host, notes.range)}" aria-label="Add a note">${icon("plus")}Add</a>`,
    },
    body: noteList(notes),
  });
