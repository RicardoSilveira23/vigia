// The figures and words that the server and the script of the page write alike: a day that is read is
// written by the script, into rows the server drew (R531). There is one copy of each rule, this one:
// `assets.ts` puts the file, its types taken off, before the script, which finds what is exported here
// in `figures`. So it imports nothing, and nothing in it is only the server's. Plain functions, no I/O.

/**
 * A whole figure in full, with thousands separators: 34,053 (I5: never shortened). Written out and not
 * left to `Intl`: a phone takes longer to load that than all else in the script before the first drawing.
 */
export function formatNumber(value: number): string {
  return String(Math.round(value)).replace(/\B(?=(?:\d{3})+$)/g, ",");
}

/** "1 visit", "1,324 visits". */
export const counted = (n: number, word: string) =>
  `${formatNumber(n)} ${word}${n === 1 ? "" : "s"}`;

/** A whole figure in thousands or millions: "142K", "1.42M", "14.2M". For 100,000 and up. */
function shortened(value: number): string {
  // Each unit is left when the rounded figure reaches the next one: 999,500 is "1.00M".
  const thousands = Math.round(value / 1_000);
  if (thousands < 1_000) return `${thousands}K`;
  const hundredths = Math.round(value / 10_000);
  if (hundredths < 1_000) return `${(hundredths / 100).toFixed(2)}M`;
  return `${(Math.round(value / 100_000) / 10).toFixed(1)}M`;
}

/**
 * A figure in a row, the total line or the small top bar: in full under 100,000, shortened from
 * there (R517). Its spoken name is formatNumber.
 */
export function rowFigure(value: number): string {
  return value < 100_000 ? formatNumber(value) : shortened(value);
}

/** A headline figure: in full under 10,000,000, shortened from there (R517). */
export function headlineFigure(value: number): string {
  return value < 10_000_000 ? formatNumber(value) : shortened(value);
}

/** A part of a whole in whole percent; above nothing and under 1 % is "under 1%" (R515). */
export function share(part: number, whole: number): string {
  const percent = whole > 0 ? (part / whole) * 100 : 0;
  if (percent > 0 && percent < 1) return "under 1%";
  return `${Math.round(percent)}%`;
}

/** How much of a whole a part is, in percent with two decimals: the width of a bar. */
export const percentOf = (part: number, whole: number) =>
  whole > 0 ? Math.min(100, Math.round((part / whole) * 10_000) / 100) : 0;

/** A change in visits: the difference of the compared spans, and the visits of the span before. */
export interface Change {
  readonly diff: number;
  readonly before: number;
}

/** The colour of a change: only from 3 visits and a tenth of the visits before (R511). */
export function changeTone({ diff, before }: Change): "up" | "down" | null {
  const size = Math.abs(diff);
  if (size < 3 || size * 10 < before) return null;
  return diff > 0 ? "up" : "down";
}

/**
 * "86 more", "6 fewer" or "the same" (R510). `figure` writes the number: pass formatNumber for a
 * spoken name, which is in full (R517).
 */
export function changeWords(diff: number, figure: (value: number) => string = rowFigure): string {
  if (diff === 0) return "the same";
  return `${figure(Math.abs(diff))} ${diff > 0 ? "more" : "fewer"}`;
}

/** A change of one day against its usual (R533): "8 fewer", "as usual". */
export const dayChangeWords = (diff: number, figure?: (value: number) => string): string =>
  diff === 0 ? "as usual" : changeWords(diff, figure);

/** The visits that have no change, said after it: "and 817 new" (R513); null without any. */
export const newWords = (
  visits: number,
  figure: (value: number) => string = rowFigure,
): string | null => (visits > 0 ? `and ${figure(visits)} new` : null);

/**
 * The bar of a site (R514), piece over piece, each with its width in percent of `most`, the largest
 * figure of the list: its visits, and with visits before them a mark there. What it gained since stands
 * out, what it lost is faint. Without visits to compare with it is plain.
 */
export function barPieces(
  visits: number,
  before: number | null,
  most: number,
): (readonly [name: "kept" | "gained" | "lost" | "was", width: number])[] {
  const part = (value: number) => (most > 0 ? Math.round((value / most) * 1000) / 10 : 0);
  const now = part(visits);
  if (before === null) return [["kept", now]];
  const was = part(before);
  const kept = ["kept", Math.min(now, was)] as const;
  if (now > was) return [["gained", now], kept, ["was", was]];
  if (now < was) return [["lost", was], kept, ["was", was]];
  return [kept, ["was", was]];
}

/**
 * A site's row on a day as it is spoken: "example.com, 42 visits, 8 fewer than a usual Mon". `visits` is
 * null for a day it was not counted (R535), `diff` for one without a usual, which `usual` names.
 */
export function siteDayWords(
  host: string,
  visits: number | null,
  diff: number | null,
  usual: string,
): string {
  if (visits === null) return `${host}, not counted`;
  const said = `${host}, ${counted(visits, "visit")}`;
  if (diff === null) return said;
  const words = dayChangeWords(diff, formatNumber);
  return `${said}, ${words}${diff === 0 ? "" : ` than ${usual}`}`;
}
