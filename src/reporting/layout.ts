import { CSS_PATH, MARK_PATH, SCRIPT_PATH } from "./assets";
import { html, type SafeHtml } from "./escape";

/** R40: stated on every page. */
export const UTC_NOTE = "Every day on this page is a UTC day.";

/** A look laid over the page: its style sheet, and the switch shown in the header. */
export interface PageLook {
  readonly css: string;
  readonly switcher: SafeHtml;
}

/** One plain semantic page. Links are relative to this server; nothing is loaded from elsewhere. */
export function renderPage(
  title: string,
  main: SafeHtml,
  options: { readonly script?: boolean; readonly look?: PageLook | undefined } = {},
): SafeHtml {
  return html`<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title} - Vigia</title>
<link rel="stylesheet" href="${CSS_PATH}">
${
  options.look === undefined
    ? null
    : html`<link rel="stylesheet" href="${options.look.css}">
`
}<link rel="icon" href="${MARK_PATH}" type="image/svg+xml">
${
  options.script === true
    ? html`<script src="${SCRIPT_PATH}" defer></script>
`
    : null
}</head>
<body>
<header>
${
  options.look === undefined
    ? null
    : html`<span class="brand"><span class="mark"></span>Vigia</span>
`
}<nav>
<a href="/">Overview</a>
<a href="/status">Status</a>
</nav>
${options.look?.switcher}</header>
<main>
${main}
<p>${UTC_NOTE}</p>
</main>
</body>
</html>
`;
}
