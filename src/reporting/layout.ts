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
  return html`<a href="${href}"><svg class="mark" viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" focusable="false"><path fill="currentColor" fill-rule="evenodd" d="${MARK_TOWER}"/><path fill="currentColor" d="${MARK_LANTERN}"/><path fill="currentColor" opacity="0.5" d="${MARK_BEAMS}"/><path fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" d="${MARK_GROUND}"/></svg>Vigia</a>`;
}

export const BRAND = brand();

/** R40: stated on every page. */
export const UTC_NOTE = "Every day on this page is a UTC day.";

/**
 * One plain semantic page. Links are relative to this server; nothing is loaded from elsewhere.
 * The header is the mark and the name as one link to the overview; the footer holds the link to
 * the status page and the UTC note.
 */
export function renderPage(
  title: string,
  main: SafeHtml,
  options: { readonly script?: boolean; readonly header?: SafeHtml } = {},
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
  html`<header>
${BRAND}
</header>`
}
<main>
${main}
</main>
<footer>
<a href="/status">Status</a>
<p>${UTC_NOTE}</p>
</footer>
</body>
</html>
`;
}
