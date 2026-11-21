import { CSS_PATH, SCRIPT_PATH } from "./assets";
import { html, type SafeHtml } from "./escape";

/** R40: stated on every page. */
export const UTC_NOTE = "Every day on this page is a UTC day.";

/** One plain semantic page. Links are relative to this server; nothing is loaded from elsewhere. */
export function renderPage(
  title: string,
  main: SafeHtml,
  options: { readonly script?: boolean } = {},
): SafeHtml {
  return html`<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title} - Vigia</title>
<link rel="stylesheet" href="${CSS_PATH}">
${
  options.script === true
    ? html`<script src="${SCRIPT_PATH}" defer></script>
`
    : null
}</head>
<body>
<header>
<nav>
<a href="/">Overview</a>
<a href="/status">Status</a>
</nav>
</header>
<main>
${main}
<p>${UTC_NOTE}</p>
</main>
</body>
</html>
`;
}
