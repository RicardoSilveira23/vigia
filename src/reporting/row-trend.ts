// Plain functions: no I/O. R168: a row's trend as bars, one SVG path, on the row's own scale from zero.
import { html, type SafeHtml } from "./escape";
import type { Point } from "./series";

export const TREND_W = 96;
export const TREND_H = 20;
/** R168: a range of more than this many days draws one bar per week. */
export const WEEKLY_AFTER = 90;
const WEEK = 7;

function n(value: number): number {
  return Number(value.toFixed(2));
}

/** The bars of the row: the days as they are, or the sum of each run of seven days past 90 days. */
export function trendBars(days: readonly Point[]): (number | null)[] {
  if (days.length <= WEEKLY_AFTER) return days.map((p) => p.value);
  const weeks: (number | null)[] = [];
  for (let i = 0; i < days.length; i += WEEK) {
    let sum: number | null = null;
    for (const p of days.slice(i, i + WEEK)) {
      if (p.value !== null) sum = (sum ?? 0) + p.value;
    }
    weeks.push(sum);
  }
  return weeks;
}

function barPath(bars: readonly [number, number][], width: number): string {
  return bars
    .map(([x, h]) => `M${n(x)} ${n(TREND_H - h)}h${n(width)}v${n(h)}h${n(-width)}z`)
    .join("");
}

/**
 * R168, R169: one bar per day of the range (per week past 90 days), 96 by 20 px, on the largest
 * bar of the row. A day with no figure or not listed has no bar. The last bar drawn is in the
 * accent. The style sheet hides the part below 700 px; the markup is the same at every width.
 */
export function renderRowTrend(input: {
  readonly title: string;
  readonly days: readonly Point[];
}): SafeHtml {
  const values = trendBars(input.days);
  const max = Math.max(0, ...values.map((v) => v ?? 0));
  const slot = TREND_W / Math.max(1, values.length);
  const width = slot > 2 ? slot - 1 : slot * 0.8;
  const drawn: [number, number][] = [];
  values.forEach((v, i) => {
    if (v === null || v <= 0 || max === 0) return;
    drawn.push([i * slot + (slot - width) / 2, Math.max(1, (v / max) * TREND_H)]);
  });
  const last = drawn.pop();
  return html`<svg class="row-trend" role="img" viewBox="0 0 ${TREND_W} ${TREND_H}" width="${TREND_W}" height="${TREND_H}"><title>${input.title}</title><path class="bars" d="${barPath(drawn, width)}" /><path class="last" d="${last === undefined ? "" : barPath([last], width)}" /></svg>`;
}
