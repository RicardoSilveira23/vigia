// The body of a hit sent by `count.js`: a query string with the fields p (page address), t (title),
// r (referrer) and w (screen width in CSS pixels). See the head of `count.js`.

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
