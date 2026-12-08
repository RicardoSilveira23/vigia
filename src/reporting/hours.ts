// Plain functions: no I/O. R276, R164: visits by weekday and UTC hour as a 7 by 24 grid in five
// steps (each cell the median over the range), and the one sentence naming the busiest stretch.

/** R276: the number of steps a cell is drawn in. */
export const STEPS = 5;
/** R164: a stretch needs at least this many adjacent hours. */
export const MIN_HOURS = 3;
/** R164: a stretch needs the top step on at least this many weekdays. */
export const MIN_DAYS = 3;

export const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"] as const;
/** R276: the two-letter names a phone shows. */
export const WEEKDAYS_SHORT = ["Mo", "Tu", "We", "Th", "Fr", "Sa", "Su"] as const;

/** Visits per weekday (Monday first) and UTC hour. */
export type Grid = readonly (readonly number[])[];

/** The hour keys of the hourly series (`2024-01-15T09`) and their visits. */
export interface HourVisits {
  readonly key: string;
  readonly visits: number;
}

/** The median of a list: the middle value, or the mean of the two middle ones; 0 for an empty list. */
export function median(values: readonly number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((x, y) => x - y);
  const mid = sorted.length >> 1;
  return sorted.length % 2 === 1
    ? (sorted[mid] ?? 0)
    : ((sorted[mid - 1] ?? 0) + (sorted[mid] ?? 0)) / 2;
}

/**
 * R276: each cell is the median visits of the stored hours that fall on its weekday and hour of
 * day, one per day of that weekday in the range. A day with no stored hour adds no value; a cell
 * with no stored hour is 0.
 */
export function hoursGrid(rows: readonly HourVisits[]): Grid {
  const values = WEEKDAYS.map(() => Array.from({ length: 24 }, () => [] as number[]));
  for (const row of rows) {
    const at = Date.parse(`${row.key}:00:00Z`);
    const hour = Number(row.key.slice(11, 13));
    if (Number.isNaN(at) || !(hour >= 0 && hour < 24)) continue;
    const day = (new Date(at).getUTCDay() + 6) % 7;
    values[day]?.[hour]?.push(row.visits);
  }
  return values.map((day) => day.map(median));
}

/** R276: the step of a cell, 0 (lowest, and every cell with no visits) to 4 (top), in fifths of the largest cell. */
export function stepOf(value: number, largest: number): number {
  if (value <= 0 || largest <= 0) return 0;
  return Math.min(STEPS - 1, Math.floor((value / largest) * STEPS));
}

export function largestCell(grid: Grid): number {
  return Math.max(0, ...grid.map((day) => Math.max(0, ...day)));
}

export type Busiest =
  /** The top step covers `from` to `to` (both included, 3 hours or more) on these weekdays (Monday = 0). */
  | {
      readonly kind: "stretch";
      readonly days: readonly number[];
      readonly from: number;
      readonly to: number;
    }
  /** No such stretch: the one cell with the most visits. */
  | { readonly kind: "hour"; readonly day: number; readonly hour: number };

/**
 * R164: the busiest stretch: the longest window of at least 3 adjacent hours that is in the top step on
 * at least 3 weekdays, with the weekdays on which every hour of the window is. Otherwise the single
 * cell with the most visits (the earliest in the week on a tie). Null when no cell has a visit.
 */
export function busiest(grid: Grid): Busiest | null {
  const largest = largestCell(grid);
  if (largest <= 0) return null;
  const top = grid.map((day) => day.map((v) => stepOf(v, largest) === STEPS - 1));
  // Every window of MIN_HOURS or more, the longest first and the earliest of equals: the first
  // that the top step covers on MIN_DAYS or more weekdays.
  const windows: [number, number][] = [];
  for (let from = 0; from < 24; from++) {
    for (let to = from + MIN_HOURS - 1; to < 24; to++) windows.push([from, to]);
  }
  windows.sort((x, y) => y[1] - y[0] - (x[1] - x[0]) || x[0] - y[0]);
  for (const [from, to] of windows) {
    const days = top.flatMap((day, d) => (day.slice(from, to + 1).every(Boolean) ? [d] : []));
    if (days.length >= MIN_DAYS) return { kind: "stretch", days, from, to };
  }
  let found = { day: 0, hour: 0 };
  let most = -1;
  for (const [d, day] of grid.entries()) {
    for (const [h, v] of day.entries()) {
      if (v > most) {
        most = v;
        found = { day: d, hour: h };
      }
    }
  }
  return { kind: "hour", ...found };
}

function hourText(hour: number): string {
  return `${String(hour).padStart(2, "0")}:00`;
}

/** The weekdays of a stretch in words: "weekdays", "every day", "Tue to Thu" or "Mon, Wed and Fri". */
function daysText(days: readonly number[]): string {
  const name = (d: number) => WEEKDAYS[d] ?? "";
  if (days.length === 7) return "every day";
  if (days.length === 5 && days.every((d, i) => d === i)) return "weekdays";
  const first = days[0] ?? 0;
  const last = days[days.length - 1] ?? 0;
  if (last - first + 1 === days.length) return `${name(first)} to ${name(last)}`;
  return `${days.slice(0, -1).map(name).join(", ")} and ${name(last)}`;
}

/** R164: the words after "Busiest:". */
export function busiestText(found: Busiest): string {
  if (found.kind === "hour") return `${WEEKDAYS[found.day] ?? ""}, ${hourText(found.hour)}`;
  return `${daysText(found.days)}, ${hourText(found.from)} to ${hourText(found.to)}`;
}
