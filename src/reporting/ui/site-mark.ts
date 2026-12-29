// A site's letter and colour (R519). Plain functions, no I/O.

import { domainToUnicode } from "node:url";

/** How many colours sites take in turn; the tokens hold them. */
export const SITE_COLOURS = 12;

/**
 * The first letter or digit a host is written with, "www." aside, upper case. An internationalised
 * host is read as written, not in its "xn--" form.
 */
export function siteLetter(host: string): string {
  const bare = host.replace(/^www\.(?=.*\.)/, "");
  const written = domainToUnicode(bare) || bare;
  // By code point, and one of them: the upper case of some letters is two.
  const [first = ""] = [...written];
  const [upper = ""] = [...first.toUpperCase()];
  return upper;
}

/**
 * Which colour a site takes, 0 to SITE_COLOURS - 1. Ids are given out in the order sites are added,
 * so the colours follow that order, and a site keeps its own when another is removed.
 */
export function siteColour(siteId: number): number {
  return (siteId - 1) % SITE_COLOURS;
}
