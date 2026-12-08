import {
  CSS_PATH,
  MARK_BEAMS,
  MARK_GROUND,
  MARK_LANTERN,
  MARK_PATH,
  MARK_TOWER,
  SCRIPT_PATH,
} from "./assets";
import { html, type SafeHtml } from "./escape";

/** The mark and the name as one link to the overview (`href` keeps the range); every header starts with it. */
export function brand(href = "/"): SafeHtml {
  return html`<a class="brand" href="${href}"><svg class="mark" viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" focusable="false"><path fill="currentColor" fill-rule="evenodd" d="${MARK_TOWER}"/><path fill="currentColor" d="${MARK_LANTERN}"/><path fill="currentColor" opacity="0.5" d="${MARK_BEAMS}"/><path fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" d="${MARK_GROUND}"/></svg><span class="brand-name">Vigia</span></a>`;
}

export const BRAND = brand();

/** The theme a reader picked; with no pick the page follows the system (R177). */
export type Theme = "light" | "dark";

/** The opening tag of every page; the handler adds the picked theme as a class on it (R179). */
export const ROOT_OPEN = '<html lang="en">';

const MOON = html`<svg class="ti-moon" width="16" height="16" viewBox="0 0 16 16" aria-hidden="true" focusable="false"><path d="M13 9.5A5.5 5.5 0 0 1 6.5 3a5.5 5.5 0 1 0 6.5 6.5z" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"/></svg>`;
const SUN = html`<svg class="ti-sun" width="16" height="16" viewBox="0 0 16 16" aria-hidden="true" focusable="false"><g fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"><circle cx="8" cy="8" r="3"/><path d="M8 1.5v1.5M8 13v1.5M1.5 8H3M13 8h1.5M3.4 3.4l1 1M11.6 11.6l1 1M3.4 12.6l1-1M11.6 4.4l1-1"/></g></svg>`;

/**
 * R178, R180: the theme button, a link to `/theme` that sets the cookie and returns to `back`. The
 * page holds both links (to dark with a moon, to light with a sun) and the style sheet shows the
 * one that matches the page: by the class the server wrote on the root, or with none by the
 * system's scheme, so the icon and the name are right in the first paint with or without script.
 * `divider` sets it off from the range control by a thin line.
 */
export function themeButton(back: string, divider = true): SafeHtml {
  const href = (to: Theme) => `/theme?to=${to}&back=${encodeURIComponent(back)}`;
  return html`${
    divider
      ? html`<span class="theme-sep" aria-hidden="true"></span>
`
      : null
  }<a class="btn theme to-dark" href="${href("dark")}" rel="nofollow" aria-label="Switch to dark">${MOON}</a>
<a class="btn theme to-light" href="${href("light")}" rel="nofollow" aria-label="Switch to light">${SUN}</a>
`;
}

/** R258: the theme as a text link for the footer; it names the theme it switches to, and the style sheet shows the one that applies. */
export function themeLink(back: string): SafeHtml {
  const href = (to: Theme) => `/theme?to=${to}&back=${encodeURIComponent(back)}`;
  return html`<a class="theme to-dark" href="${href("dark")}" rel="nofollow">Dark theme</a>
<a class="theme to-light" href="${href("light")}" rel="nofollow">Light theme</a>
`;
}

/** The title of the status page, which does not link to itself from its footer. */
const STATUS_TITLE = "Collection status";

/** R40: stated on every page. */
export const UTC_NOTE = "Every day is a UTC day.";

/**
 * One plain semantic page. Links are relative to this server; nothing is loaded from elsewhere.
 * The header is the mark and the name as one link to the overview; the footer holds the UTC note
 * (with when the data was last updated, where the page knows) and the link to the status page.
 */
export function renderPage(
  title: string,
  main: SafeHtml,
  options: {
    readonly script?: boolean;
    readonly header?: SafeHtml;
    /** The address the theme button of the default header returns to; the overview when none. */
    readonly back?: string;
    /** R258: the links of the footer row (theme, CSV, Share view), which also holds Collection status; none on the other pages. */
    readonly controls?: SafeHtml;
    /** The end of the last successful hourly run as a `time` element; the footer says when the data was last updated. */
    readonly updated?: SafeHtml | null;
    /** A note a page adds to the one footer, before the UTC sentence. */
    readonly note?: string;
  } = {},
): SafeHtml {
  return html`<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title} - Vigia</title>
<link rel="stylesheet" href="${CSS_PATH}">
<link rel="icon" href="${MARK_PATH}" type="image/svg+xml">
${
  options.script === true
    ? html`<script src="${SCRIPT_PATH}" defer></script>
`
    : null
}</head>
<body>
${
  options.header ??
  html`<header class="overview-header">
${BRAND}
${themeButton(options.back ?? "/", false)}</header>`
}
<main>
${main}
</main>
<footer>
${
  options.note === undefined
    ? null
    : html`<p>${options.note}</p>
`
}<p>${UTC_NOTE}${options.updated == null ? null : html`<span class="updated"> Updated hourly<span class="last">, last at ${options.updated}</span>.</span>`}</p>
${
  options.controls === undefined
    ? title === STATUS_TITLE
      ? null
      : html`<a href="/status">Collection status</a>
`
    : html`<div class="footer-links">
${options.controls}<a href="/status">Collection status</a>
</div>
`
}</footer>
</body>
</html>
`;
}
