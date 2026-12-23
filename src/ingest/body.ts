// R7, R13: the hit carried by `POST /count` (body) and `GET /count.gif` (query). Pure.
// The format is the beacon's (src/beacon/body.ts): a query string with p (page address, with its
// campaign if it has one), t (title), r (referrer) and w (screen width in CSS pixels), each once
// and nothing else. A 2.2 beacon sends the page's whole query in p.
import { type Hit, MAX_BODY_BYTES, parseHitBody } from "../beacon/body";

export { MAX_BODY_BYTES };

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

/** The beacon's four fields, empty title and referrer as none. */
export function parseFields(text: string): HitFields | null {
  const hit: Hit | null = parseHitBody(text);
  if (hit === null) return null;
  return {
    page: hit.page,
    title: hit.title === "" ? null : hit.title,
    referrer: hit.referrer === "" ? null : hit.referrer,
    width: hit.width,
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
