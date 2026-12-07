// R107, R108: a ranked list: its first rows with a bar and a share each, the rest behind a disclosure.

import { html, type SafeHtml } from "./escape";
import { markedHtml, markedText, NOT_LISTED } from "./series";
import { plain } from "./terms";

/** R107: a ranked list shows this many rows before its disclosure. */
export const SHOWN_ROWS = 10;

/** R108: the head of the share column. */
export const SHARE_HEAD = plain("share");

export interface RankedCell {
  readonly text: SafeHtml | string;
  /** The classes of the cell. */
  readonly cls?: string;
}

export interface RankedRow {
  /** The row head: the label, a link or an own-name mark. */
  readonly head: SafeHtml | string;
  /** The cells after the head, one per figure column. */
  readonly cells: readonly RankedCell[];
  /** The figure the list ranks by; null when the row is not listed for it. */
  readonly figure: number | null;
}

interface Ranked {
  /** The name the filter field is labelled with. */
  readonly name: string;
  readonly caption: string;
  /** The head of the label column. */
  readonly head: string;
  /** The heads of the figure columns, in the order of each row's cells. */
  readonly columns: readonly string[];
  readonly rows: readonly RankedRow[];
  /** The remainder row: last, with no bar. */
  readonly other: RankedRow | null;
  /** The total the shares are of: every figure of the list, "other" included. */
  readonly total: number;
  readonly estimate: boolean;
  readonly partial: boolean;
}

/** The share as a number with its marks, or why there is none: the words stand in for a figure. */
function shareOf(part: number | null, whole: number): string | null {
  if (part === null || whole === 0) return null;
  return `${((part / whole) * 100).toFixed(1)}%`;
}

/** R108: a share of the list total to one decimal, with the marks of a figure that rests on estimates, as text. */
export function shareText(
  part: number | null,
  whole: number,
  estimate: boolean,
  partial: boolean,
): string {
  if (part === null) return NOT_LISTED;
  const share = shareOf(part, whole);
  return share === null ? "n/a" : markedText(share, estimate, partial);
}

/** `shareText` for a visible cell: the incomplete mark is the icon. */
export function shareHtml(
  part: number | null,
  whole: number,
  estimate: boolean,
  partial: boolean,
): SafeHtml {
  const share = part === null ? null : shareOf(part, whole);
  return share === null
    ? html`${shareText(part, whole, estimate, partial)}`
    : markedHtml(share, estimate, partial);
}

/** R108: a bar as wide as the row's figure is of the list's largest. */
function bar(figure: number | null, largest: number): SafeHtml {
  const width = figure === null || largest <= 0 ? 0 : Math.round((figure / largest) * 1000) / 10;
  return html`<svg class="rank-bar" viewBox="0 0 100 4" preserveAspectRatio="none" aria-hidden="true" focusable="false"><rect width="${String(width)}" height="4"/></svg>`;
}

function renderRow(list: Ranked, row: RankedRow, largest: number, withBar: boolean): SafeHtml {
  const cells = row.cells.map(
    (c, i) =>
      html`<td${c.cls === undefined ? null : html` class="${c.cls}"`} data-label="${list.columns[i] ?? ""}">${c.text}</td>`,
  );
  const share = shareHtml(row.figure, list.total, list.estimate, list.partial);
  return html`<tr><th scope="row">${row.head}${withBar ? bar(row.figure, largest) : null}</th>${cells}<td data-label="${SHARE_HEAD}">${share}</td></tr>\n`;
}

function renderTable(
  list: Ranked,
  rows: readonly SafeHtml[],
  caption: SafeHtml | null,
  stack: boolean,
): SafeHtml {
  const heads = [...list.columns, SHARE_HEAD];
  return html`<table${stack ? html` class="stack"` : null}>
${caption}<colgroup><col>${heads.map(() => html`<col class="fig">`)}</colgroup>
<thead><tr><th scope="col">${list.head}</th>${heads.map((c) => html`<th scope="col">${c}</th>`)}</tr></thead>
<tbody>
${rows}</tbody>
</table>
`;
}

/**
 * R107: the first `SHOWN_ROWS` rows in a table; when the list has more, the rest and the "other"
 * row are in a second table inside a disclosure that names the count and opens without script.
 * R86: the list is marked for the filter only then; the script shows the field once it is open.
 */
export function renderRanked(list: Ranked): SafeHtml {
  const largest = list.rows.reduce((max, r) => Math.max(max, r.figure ?? 0), 0);
  const drawn = list.rows.map((r) => renderRow(list, r, largest, true));
  const other = list.other === null ? [] : [renderRow(list, list.other, largest, false)];
  // R111: a list with more than two figure columns stacks the extra figures under its label. Every
  // column after the label is a fixed 6.5rem one, a text column such as a kind included, so a third
  // one would leave the label under 20px at 393px: the count is of all of them, not of numbers only.
  const stack = list.columns.length + 1 > 2;
  const caption = html`<caption>${list.caption}</caption>
`;
  if (list.rows.length <= SHOWN_ROWS) {
    return html`<div class="ranked">
${renderTable(list, [...drawn, ...other], caption, stack)}</div>
`;
  }
  // The second table is named too, for a reader that moves from table to table.
  const restCaption = html`<caption class="visually-hidden">${list.caption}, from row ${String(SHOWN_ROWS + 1)}</caption>
`;
  return html`<div class="ranked" data-filter="${list.name}">
${renderTable(list, drawn.slice(0, SHOWN_ROWS), caption, stack)}<details>
<summary>Show all ${String(list.rows.length)}</summary>
${renderTable(list, [...drawn.slice(SHOWN_ROWS), ...other], restCaption, stack)}</details>
</div>
`;
}
