// The reader's chart type pick (R307 to R311): a cookie read once per request and passed down as a
// value, the link that sets it and the control that holds the links. Pure functions; the handler
// does the I/O.

import type { ChartType } from "./chart";
import { html, type SafeHtml } from "./escape";

export const CHART_COOKIE = "vigia-chart";
const YEAR_SECONDS = 365 * 24 * 3600;

export function isChartType(value: string | null | undefined): value is ChartType {
  return value === "bars" || value === "line";
}

/** R310: the pick in a Cookie header; no cookie, or a value that is not one of the two, is bars. */
export function chartTypeOf(cookieHeader: string | null): ChartType {
  if (cookieHeader === null) return "bars";
  for (const part of cookieHeader.split(";")) {
    const at = part.indexOf("=");
    if (at < 0 || part.slice(0, at).trim() !== CHART_COOKIE) continue;
    const value = part.slice(at + 1).trim();
    // The first cookie of that name decides.
    return isChartType(value) ? value : "bars";
  }
  return "bars";
}

/** R308: the same attributes as the theme cookie; the value is one of two words. */
export function chartCookie(type: ChartType): string {
  return `${CHART_COOKIE}=${type}; Path=/; Max-Age=${YEAR_SECONDS}; SameSite=Lax; HttpOnly`;
}

const BARS_ICON = html`<svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true" focusable="false"><g fill="currentColor"><rect x="2" y="8" width="3" height="6" rx="1"/><rect x="6.5" y="3" width="3" height="11" rx="1"/><rect x="11" y="6" width="3" height="8" rx="1"/></g></svg>`;
const LINE_ICON = html`<svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true" focusable="false"><path d="M1.5 12.5L5.5 7.5l3 2.5 6-6.5V14.5H1.5z" class="ar"/><path d="M1.5 12.5L5.5 7.5l3 2.5 6-6.5" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/></svg>`;

/**
 * R307, R308, R315: two icon segments, each a link to `/chart` that sets the pick and returns to
 * `back`; the word is the accessible name and the tooltip, and the current one is marked.
 */
export function renderChartTypes(back: string, current: ChartType): SafeHtml {
  const link = (to: ChartType, word: string, icon: SafeHtml) =>
    html`<a class="ct-ico" href="/chart?to=${to}&amp;back=${encodeURIComponent(back)}" rel="nofollow" title="${word}"${current === to ? html` aria-current="true"` : null}>${icon}<span class="visually-hidden">${word}</span></a>
`;
  return html`<div class="grains ctype" role="group" aria-label="Chart type">
${link("bars", "Bars", BARS_ICON)}${link("line", "Line", LINE_ICON)}</div>`;
}
