// The Errors section of a site page: status classes per day or month and the paths answered 404 or 5xx (R35, R39 to R43, R52).
import { floorDay } from "../collection/window";
import { datasetUnavailable, NO_DATA_NOTE, UNAVAILABLE_NOTE } from "./breakdowns";
import { type ClassPoints, STATUS_CLASSES, type StatusClass } from "./chart";
import { dueEnd } from "./due";
import type { SafeHtml } from "./escape";
import type { ResolvedRange } from "./range";
import type { ReportingStore, StatusRow } from "./read-store";
import { buildPoints } from "./series";

export const NO_5XX_NOTE = "No server errors are stored for this range.";
export const NO_404_NOTE = "No addresses that were not found are stored for this range.";

const ROW_KEY: Readonly<Record<StatusClass, "s2xx" | "s3xx" | "s4xx" | "s5xx" | "sOther">> = {
  "2xx": "s2xx",
  "3xx": "s3xx",
  "4xx": "s4xx",
  "5xx": "s5xx",
  other: "sOther",
};

export interface Section {
  readonly markup: SafeHtml;
  readonly estimate: boolean;
}

export const NOT_DUE_NOTE = "No whole UTC day of this range has ended yet.";

/** The note of a section with nothing to show: nothing due yet, unavailable on the plan, or no data. */
export function emptyNote(
  store: ReportingStore,
  dataset: string,
  site: string,
  due: number,
): string {
  if (due === 0) return NOT_DUE_NOTE;
  return datasetUnavailable(store, dataset, site, true) ? UNAVAILABLE_NOTE : NO_DATA_NOTE;
}

/** One series of points per status class over the span of the range, from the stored status rows. */
export function statusPoints(
  rows: readonly StatusRow[],
  range: ResolvedRange,
  now: Date,
): ClassPoints {
  const resolution = range.resolution === "month" ? "month" : "day";
  // The span is whole days, so that daily buckets line up whatever the range start is.
  const span = {
    start: floorDay(range.start),
    end: new Date(Math.max(range.end.getTime(), floorDay(range.start).getTime())),
  };
  const stored = new Map(rows.map((r) => [r.key, r.days * 24]));
  const sampled = new Set(rows.filter((r) => r.sampled).map((r) => r.key));
  const dueDay = dueEnd(now, "day");
  return Object.fromEntries(
    STATUS_CLASSES.map((c) => {
      // A bucket with stored days and no row of a class counted none of it: zero, not a gap.
      const values = new Map(rows.map((r) => [r.key, r[ROW_KEY[c]]]));
      return [c, buildPoints(span, resolution, values, sampled, stored, dueDay)];
    }),
  ) as unknown as ClassPoints;
}
