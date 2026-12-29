// A site's usual week (R540a): the mean visits of each weekday as a bar with its figure over it and its
// day under it, Monday first. Text in, escaped HTML out.
import type { UsualWeek } from "../queries";
import { chartScale, formatNumber, rowFigure } from "./format";
import { type Html, html } from "./html";
import { section } from "./shell";

const WEEKDAYS = [
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
  "Sunday",
] as const;

/** A mean as it is read: whole from 10 visits up, else with one decimal: "50", "2.5". */
function meanWords(mean: number, figure: (value: number) => string): string {
  const tenths = Math.round(mean * 10) / 10;
  return tenths < 10 ? String(tenths) : figure(Math.round(mean));
}

/**
 * The card of the week, nothing for a site too new to have one. Each day carries its number as
 * `Date.getUTCDay` gives it, 0 for Sunday, so that the script finds the one of a day.
 */
export function weekCard(week: UsualWeek | null): Html[] {
  if (week === null) return [];
  const heights = chartScale(week.days);
  const days = WEEKDAYS.map((name, i) => {
    const mean = week.days[i] ?? 0;
    const full = meanWords(mean, formatNumber);
    return html`<li data-weekday="${(i + 1) % 7}"><span class="sr">${name}, ${full} ${full === "1" ? "visit" : "visits"}</span><span class="week-day" aria-hidden="true"><b>${meanWords(mean, rowFigure)}</b><svg height="${heights[i] ?? 0}%"/></span><small aria-hidden="true">${name.slice(0, 3)}</small></li>`;
  });
  const side = html`<span class="aside">Average, last ${week.weeks} weeks</span>`;
  return [
    section({
      part: "week",
      head: { title: "A usual week", side },
      body: html`<ul class="week">${days}</ul>`,
    }),
  ];
}
