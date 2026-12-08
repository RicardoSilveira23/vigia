// Plain functions: no I/O. R168: a row's trend as bars, two SVG paths (the last bar apart), on the row's own scale from zero.

import { html, type SafeHtml } from "./escape";
import { scaleTop } from "./scale";
import type { Point } from "./series";

export const TREND_W = 96;
export const TREND_H = 20;
/** R168: a range of more than this many days draws one bar per week. */
export const WEEKLY_AFTER = 90;
const WEEK = 7;
const DAY_MS = 86_400_000;

export type TrendUnit = "hour" | "day" | "week";

/** R168: the unit of a bar: an hour for a range of one day, a week past 90 days, else a day. */
export function trendUnit(span: { readonly start: Date; readonly end: Date }): TrendUnit {
  const length = span.end.getTime() - span.start.getTime();
  if (length <= DAY_MS) return "hour";
  return length > WEEKLY_AFTER * DAY_MS ? "week" : "day";
}

function n(value: number): number {
  return Number(value.toFixed(2));
}

/**
 * The bars of the row: the points as they are, or for weeks the average per day of the days that
 * have a figure in each run of seven, counted back from the last point so the last bar is always
 * the latest seven days. A run with no figure is a gap.
 */
export function trendBars(points: readonly Point[], unit: TrendUnit): (number | null)[] {
  if (unit !== "week") return points.map((p) => p.value);
  const weeks: (number | null)[] = [];
  for (let end = points.length; end > 0; end -= WEEK) {
    const figures = points
      .slice(Math.max(0, end - WEEK), end)
      .flatMap((p) => (p.value === null ? [] : [p.value]));
    weeks.unshift(
      figures.length === 0 ? null : figures.reduce((a, v) => a + v, 0) / figures.length,
    );
  }
  return weeks;
}

function barPath(bars: readonly [number, number][], width: number): string {
  return bars
    .map(([x, h]) => `M${n(x)} ${n(TREND_H - h)}h${n(width)}v${n(h)}h${n(-width)}z`)
    .join("");
}

/**
 * R168, R169, R242: one bar per hour, day or week (see `trendUnit`), 96 by 20 px, on the row's
 * own count axis (`scaleTop` with whole steps, so a row of ones stays low instead of filling the box). A day with no figure or not listed has no bar. The svg names the count at its top in `data-top`, so the touch run can check it against the bars (R256). The last bar drawn is in the
 * accent. The style sheet hides the part below 700 px; the markup is the same at every width.
 */
export function renderRowTrend(input: {
  readonly title: string;
  readonly points: readonly Point[];
  readonly unit: TrendUnit;
}): SafeHtml {
  const values = trendBars(input.points, input.unit);
  const max = scaleTop(values, { whole: true });
  const slot = TREND_W / Math.max(1, values.length);
  const width = slot > 2 ? slot - 1 : slot * 0.8;
  const drawn: [number, number][] = [];
  values.forEach((v, i) => {
    if (v === null || v <= 0) return;
    drawn.push([i * slot + (slot - width) / 2, Math.max(1, (v / max) * TREND_H)]);
  });
  const last = drawn.pop();
  return html`<svg class="row-trend" role="img" viewBox="0 0 ${TREND_W} ${TREND_H}" width="${TREND_W}" height="${TREND_H}" data-top="${max}"><title>${input.title}</title><path class="bars" d="${barPath(drawn, width)}" /><path class="last" d="${last === undefined ? "" : barPath([last], width)}" /></svg>`;
}
