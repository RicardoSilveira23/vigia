// R173, R174: the CSV of a site tab. Plain functions: a block is a name, a header row and rows of
// cells; the writer follows RFC 4180 (CRLF, quotes only where a field needs them) and keeps a
// spreadsheet from reading a cell as a formula.

/** One cell: text, a figure written as stored, or nothing (a gap). */
export type Cell = string | number | null;

/** One table of a file: its name, the header row and the rows. */
export interface CsvBlock {
  readonly title: string;
  readonly header: readonly string[];
  readonly rows: readonly (readonly Cell[])[];
}

const EOL = "\r\n";
const FORMULA_START = new Set(["=", "+", "-", "@", "\t", "\r"]);

/** R174: a cell that starts as a formula starts is written behind a single quote. */
function safe(text: string): string {
  return FORMULA_START.has(text.charAt(0)) ? `'${text}` : text;
}

function field(cell: Cell): string {
  const text = safe(cell === null ? "" : String(cell));
  return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

function line(cells: readonly Cell[]): string {
  return `${cells.map(field).join(",")}${EOL}`;
}

/** R173: each block's name, its header row and its rows; one empty line between blocks. */
export function formatCsv(blocks: readonly CsvBlock[]): string {
  return blocks
    .map((b) => `${line([b.title])}${line(b.header)}${b.rows.map(line).join("")}`)
    .join(EOL);
}

/** A file name of the characters `A-Za-z0-9._-` only; anything else becomes a hyphen. */
export function safeFileName(parts: readonly string[], extension: string): string {
  const name = parts.map((p) => p.replace(/[^A-Za-z0-9._-]/g, "-")).join("-");
  return `${name}.${extension}`;
}

/** A computed figure at a fixed number of decimals, with no float noise; a gap stays a gap. */
export function round(value: number | null, decimals: number): number | null {
  return value === null ? null : Number(value.toFixed(decimals));
}
