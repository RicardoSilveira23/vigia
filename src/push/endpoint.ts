// Where a push message may go (R458). Plain functions, no I/O.

/** The push services of Chrome and Firefox, by their whole name. */
const SERVICES: ReadonlySet<string> = new Set([
  "fcm.googleapis.com",
  "updates.push.services.mozilla.com",
]);
/** Those of Safari and Edge, which answer under many names below one. */
const SERVICES_BELOW = [".push.apple.com", ".notify.windows.com"] as const;

export const MAX_ENDPOINT = 2048;

const LABEL = "[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?";
/**
 * An https address as a browser writes one: a lower-case name, no port, no credentials, then a
 * path and query of printable ASCII without "#" or "\".
 */
const ENDPOINT = new RegExp(`^https://(${LABEL}(?:\\.${LABEL})+)(/[!-"$-\\[\\]-~]*)$`);

export interface Endpoint {
  /** The push service's name; the port is always 443. */
  readonly host: string;
  /** Path and query, as sent on the request line. */
  readonly path: string;
}

/**
 * The parts of an endpoint a message may be sent to, or null. Only the one spelling a browser
 * gives passes: what the check reads and what the request carries are then the same text.
 */
export function endpointOf(text: string): Endpoint | null {
  if (text.length > MAX_ENDPOINT) return null;
  const match = ENDPOINT.exec(text);
  if (match === null) return null;
  const [, host = "", path = ""] = match;
  if (!SERVICES.has(host) && !SERVICES_BELOW.some((name) => host.endsWith(name))) return null;
  // A path the URL parser would rewrite, such as one with "/../".
  return URL.parse(text)?.href === text ? { host, path } : null;
}
