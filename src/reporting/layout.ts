import { CSS_PATH, FONT_PATHS, ICON_PATH, SCRIPT_PATH, TOUCH_ICON_PATH } from "./assets";
import { bandHeader, type Chrome, renderChrome } from "./chrome";
import { html, type SafeHtml } from "./escape";

export type { Theme } from "./chrome";

/** The opening tag of every page; the handler adds the picked theme as a class on it (R179). */
export const ROOT_OPEN = '<html lang="en">';

/** R376: both weights of Inter asked for with the style sheet, from this origin, so the swap comes early. */
const FONT_LINKS = html`${FONT_PATHS.map(
  (path) =>
    html`<link rel="preload" href="${path}" as="font" type="font/woff2" crossorigin>
`,
)}`;

/** The title of the status page, which does not link to itself from its footer. */
const STATUS_TITLE = "Collection status";

/** When the figures were last updated and when the next hourly run is due, as `time` elements. */
export interface Updated {
  /** Null when no run has succeeded yet. */
  readonly last: SafeHtml | null;
  readonly next: SafeHtml;
  /** R368: the newest run failed, so the figures are from the last good one and the next run is a try. */
  readonly failed?: boolean;
}

/** The footer's line: when the figures are from and when the next run is due. */
function updatedLine(updated: Updated): SafeHtml {
  if (updated.failed !== true) return html`Updated ${updated.last}, next at ${updated.next}.`;
  return updated.last === null
    ? html`Next try at ${updated.next}.`
    : html`Figures from ${updated.last}, next try at ${updated.next}.`;
}

/** The link to Collection status: it carries the page it is followed from, for its back link. */
export function statusHref(self: string): string {
  return self === "/" ? "/status" : `/status?from=${encodeURIComponent(self)}`;
}

/**
 * One plain semantic page. Links are relative to this server; nothing is loaded from elsewhere.
 * The chrome (header, range, bottom bar) comes from `renderChrome`; a page with none gets the plain
 * header of the mark and the theme button. The footer says when the figures were updated and links
 * to Collection status (the look doc, Layout).
 */
export function renderPage(
  title: string,
  main: SafeHtml,
  options: {
    readonly script?: boolean;
    readonly chrome?: Chrome;
    /** The last successful hourly run and the next one; the footer says when the data was updated. */
    readonly updated?: Updated | null;
    /** A note a page adds to the one footer, before the update line. */
    readonly note?: string;
    /** What the page adds to the band under the header (R368's notice). */
    readonly band?: SafeHtml | null;
  } = {},
): SafeHtml {
  const chrome = options.chrome ?? renderChrome({ kind: "plain" });
  const updated = options.updated ?? null;
  return html`<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title} - Vigia</title>
<link rel="stylesheet" href="${CSS_PATH}">
${FONT_LINKS}<link rel="icon" href="${ICON_PATH}" type="image/svg+xml">
<link rel="apple-touch-icon" href="${TOUCH_ICON_PATH}">
${
  options.script === true
    ? html`<script src="${SCRIPT_PATH}" defer></script>
`
    : null
}</head>
<body>
<a class="skip" href="#main">Skip to content</a>
${options.band === undefined || options.band === null ? chrome.header : bandHeader(chrome.top, options.band)}
${
  chrome.range === null
    ? null
    : html`${chrome.range}
`
}<main id="main" tabindex="-1">
${main}
</main>
<footer>
${
  options.note === undefined
    ? null
    : html`<p>${options.note}</p>
`
}${
  updated === null
    ? null
    : html`<p><span class="updated">${updatedLine(updated)}</span></p>
`
}${
  title === STATUS_TITLE
    ? null
    : html`<a href="${statusHref(chrome.self)}">Collection status</a>
`
}</footer>
${chrome.bar}</body>
</html>
`;
}
