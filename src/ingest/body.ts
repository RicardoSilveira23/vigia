// R7, R13: the hit carried by `POST /count` (body) and `GET /count.gif` (query). Pure.
// The format is the beacon's: a query string with p (page address, with its query), t (title),
// r (referrer) and w (screen width in CSS pixels), each once and nothing else.
// TODO(#321): the beacon ticket exports `parseHitBody` from src/beacon/body.ts for this format;
// once it is merged, `parseFields` becomes a call to it.

export const MAX_BODY_BYTES = 2_048;

export interface HitFields {
  /** The page address as sent: an absolute URL, or for a bare pixel a path. */
  readonly page: string;
  readonly title: string | null;
  readonly referrer: string | null;
  readonly width: number | null;
}

/** A hit as the listener counts it. */
export interface ParsedHit {
  /** The page's host, lower case; null for a bare pixel, whose host comes from Referer. */
  readonly host: string | null;
  /** Path and query of the page. */
  readonly address: string;
  readonly title: string | null;
  readonly referrer: string | null;
  readonly width: number | null;
}

const FIELDS = new Set(["p", "t", "r", "w"]);

/** The four fields of a beacon hit, or null when one is missing, repeated, unknown or malformed. */
export function parseFields(text: string): HitFields | null {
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
  return {
    page,
    title: title === "" ? null : title,
    referrer: referrer === "" ? null : referrer,
    width: Number(width),
  };
}

function absolute(fields: HitFields): ParsedHit | null {
  const url = URL.parse(fields.page);
  if (url === null || (url.protocol !== "https:" && url.protocol !== "http:")) return null;
  return {
    host: url.hostname,
    address: `${url.pathname}${url.search}`,
    title: fields.title,
    referrer: fields.referrer,
    width: fields.width,
  };
}

/** The body of `POST /count`: the four fields, the page an absolute http(s) URL. */
export function parseBody(text: string): ParsedHit | null {
  const fields = parseFields(text);
  return fields === null ? null : absolute(fields);
}

/**
 * The query of `GET /count.gif` (without `?`): the beacon's four fields, or only `p` holding a
 * path, as a hand-written image tag sends (no title, referrer or width).
 */
export function parsePixelQuery(query: string): ParsedHit | null {
  const fields = parseFields(query);
  if (fields !== null) return absolute(fields);
  const params = [...new URLSearchParams(query)];
  const [only] = params;
  if (params.length !== 1 || only === undefined || only[0] !== "p") return null;
  const path = only[1];
  if (!path.startsWith("/") || path.startsWith("//")) return null;
  return { host: null, address: path, title: null, referrer: null, width: null };
}
