// The body of a hit sent by `count.js`: a query string (URLSearchParams, UTF-8), POSTed as text/plain
// to the script's address with `.js` cut off, or as the query of `GET <that>.gif` when fetch is missing
// or fails, as where a page's policy allows images alone. Should both arrive, the second is a reload
// (R14b). Either has a referrer policy of its own: under a page's `no-referrer` or `same-origin` Safari
// and Firefox send no origin, with sendBeacon neither, and the hit would be refused (R11).
// The four fields, all present and no other, since a 2.2 server refuses a fifth:
//   p  page address: the canonical link when it is on the same host, else the location; without its
//      query and fragment (300 characters), then the location's one campaign parameter that
//      `ingest/rules/campaign.ts` would pick (64)
//   t  title (200, may be empty)
//   r  referrer (300, may be empty)
//   w  screen width in CSS pixels
// A path changed through the history, without a load, sends one more hit: p from the location, never
// the canonical link, r the address before the change without its query, t as it is 1 s later, or
// sooner when the page is hidden or its path changes again. A tab changed before it is first seen
// sends only the page then open, with the first referrer and, if p has none, the first campaign.
// Over MAX_BODY_BYTES the script cuts t, then r. The longest p alone always fits.

export const MAX_BODY_BYTES = 2_048;

export type Hit = { page: string; title: string; referrer: string; width: number };

const FIELDS = new Set(["p", "t", "r", "w"]);

/** The hit in a body, or null when the body is too large, repeats or adds a field, or lacks one. */
export function parseHitBody(text: string): Hit | null {
  if (new TextEncoder().encode(text).length > MAX_BODY_BYTES) return null;
  const seen = new Map<string, string>();
  for (const [key, value] of new URLSearchParams(text)) {
    if (!FIELDS.has(key) || seen.has(key)) return null;
    seen.set(key, value);
  }
  const page = seen.get("p");
  const title = seen.get("t");
  const referrer = seen.get("r");
  const width = seen.get("w");
  if (page === undefined || page === "" || title === undefined || referrer === undefined) {
    return null;
  }
  if (width === undefined || !/^[0-9]{1,5}$/.test(width)) return null;
  return { page, title, referrer, width: Number(width) };
}
