// R290: the line drawing of a count per bucket, shared by the Traffic chart and the one-page chart.
// A pure function of the points and the two scales: the accent line over its soft area.
import type { Point } from "./series";

export interface LinePaths {
  readonly solid: string;
  readonly dashed: string;
  readonly area: string;
}

/**
 * The paths through the values: a run of buckets with data is one stroke, a missing bucket (no
 * data, not listed, or not collected yet) ends it, a run of one is a dot. The segment into a
 * partial bucket is a separate dashed stroke. The bucket at `open` (-1 for none) is not drawn; its
 * mark is the caller's. The area closes each run down to `base`.
 */
export function linePaths(
  points: readonly Point[],
  open: number,
  x: (i: number) => number,
  y: (value: number) => number,
  base: number,
): LinePaths {
  const values = points.map((p, i) => (i === open ? null : p.value));
  const dashedInto = points.map((p, i) => p.partial && i !== open);
  let solid = "";
  let dashed = "";
  let area = "";
  const at = (i: number) => `${x(i)} ${y(values[i] ?? 0)}`;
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
      solid += `M${at(start)}h.01 `;
      continue;
    }
    let pen = -1;
    let outline = `M${x(start)} ${base}L${at(start)}`;
    for (let k = start + 1; k <= end; k++) {
      outline += `L${at(k)}`;
      if (dashedInto[k]) {
        dashed += `M${at(k - 1)}L${at(k)} `;
        continue;
      }
      solid += `${pen === k - 1 ? "" : `M${at(k - 1)}`}L${at(k)} `;
      pen = k;
    }
    area += `${outline}L${x(end)} ${base}Z `;
  }
  return { solid: solid.trim(), dashed: dashed.trim(), area: area.trim() };
}
