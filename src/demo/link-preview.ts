// The demo's link preview: the Open Graph and Twitter card tags that give a shared address a title,
// a line and a picture. Only the snapshot adds them, so the private dashboard has none. They go in
// the head, so nothing a page shows changes.

import { join } from "node:path";
import { html } from "../reporting/escape";

export const CARD_TITLE = "Vigia demo";
export const CARD_LINE = "A private dashboard for websites behind Cloudflare";
export const CARD_DESCRIPTION = `Is anyone reading your sites, and is something broken? ${CARD_LINE}, shown with made-up data.`;
export const CARD_ALT =
  "The Vigia mark and name above its overview of three sites: visits and page views, a site that needs a look, and each site with its trend and change.";
export const CARD_WIDTH = 1200;
export const CARD_HEIGHT = 630;
/** The picture, drawn from the seeded overview by `scripts/social-card.ts`. */
export const CARD_FILE = join(import.meta.dir, "social-card.png");
/** Where the demo serves it. */
export const CARD_PATH = "/social-card.png";

const HOST = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/i;

/** The origin of a bare host name, or null for anything else. */
export function demoOrigin(host: string): string | null {
  return HOST.test(host) ? `https://${host}` : null;
}

/** The page with the tags before the end of its head; `key` is the view's path and query. */
export function withLinkPreview(page: string, origin: string, key: string): string {
  const image = `${origin}${CARD_PATH}`;
  const tags = html`<meta name="description" content="${CARD_DESCRIPTION}">
<meta property="og:type" content="website">
<meta property="og:site_name" content="Vigia">
<meta property="og:title" content="${CARD_TITLE}">
<meta property="og:description" content="${CARD_DESCRIPTION}">
<meta property="og:url" content="${origin}${key}">
<meta property="og:image" content="${image}">
<meta property="og:image:type" content="image/png">
<meta property="og:image:width" content="${CARD_WIDTH}">
<meta property="og:image:height" content="${CARD_HEIGHT}">
<meta property="og:image:alt" content="${CARD_ALT}">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:title" content="${CARD_TITLE}">
<meta name="twitter:description" content="${CARD_DESCRIPTION}">
<meta name="twitter:image" content="${image}">
<meta name="twitter:image:alt" content="${CARD_ALT}">
`;
  // A function, so a `$` in the tags is not read as a replacement pattern.
  return page.replace("</head>", () => `${tags.toString()}</head>`);
}
