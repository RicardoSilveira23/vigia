import { meanOf } from "./usual";

/**
 * R295, R296, R297: the preceding range as one path, shared by the one-page bars and the Traffic
 * chart. A vertex sits at the centre of each bucket at its value and the segments are straight, so
 * the stroke holds only `M` and `L`. A bucket with no figure ends the stroke; a run of one bucket
 * is a dot, returned apart as `M x y h.01` subpaths (a zero-length stroke the round cap shows) so
 * the page can style it without a dash. `x` and `y` give the
 * chart's own units, already rounded.
 */
export function comparisonPath(
  values: readonly (number | null)[],
  x: (i: number) => number,
  y: (value: number) => number,
): { line: string; dots: string } {
  const at = (i: number) => `${x(i)} ${y(values[i] ?? 0)}`;
  let d = "";
  let dots = "";
  let i = 0;
  while (i < values.length) {
    if (values[i] == null) {
      i++;
      continue;
    }
    const start = i;
    while (i + 1 < values.length && values[i + 1] != null) i++;
    const end = i++;
    if (end === start) {
      dots += `M${at(start)}h.01 `;
      continue;
    }
    d += `M${at(start)}`;
    for (let k = start + 1; k <= end; k++) d += `L${at(k)}`;
    d += " ";
  }
  return { line: d.trim(), dots: dots.trim() };
}

/**
 * R341: the level of the dashed line: the mean per bucket of the period before, given as the whole
 * buckets of it (a bucket with no figure is left out); at All, the mean of the buckets shown. Null
 * without earlier figures, and then there is no line.
 */
export function comparisonLevel(values: readonly (number | null)[]): number | null {
  return meanOf(values.filter((v): v is number => v !== null));
}
