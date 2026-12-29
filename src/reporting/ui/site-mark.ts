// A site's letter and colour (R519). Plain functions, no I/O.

import { domainToUnicode } from "node:url";
import type { Site } from "../../store";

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
 * Which colour a site takes, 0 to SITE_COLOURS - 1: by the order the sites were added, then from
 * the start again. `sites` are all the sites of the instance, in any order.
 */
export function siteColour(siteId: number, sites: readonly Site[]): number {
  const added = [...sites].sort((a, b) => a.addedAt - b.addedAt || a.id - b.id);
  const position = added.findIndex((site) => site.id === siteId);
  return Math.max(0, position) % SITE_COLOURS;
}
