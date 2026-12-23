// R14a and R17: the referrer as a name. Pure; takes the referrer text and the site hosts.
import { REFERRER_GROUPS } from "./lists/referrer-groups";
import { SPAM_REFERRERS } from "./lists/referrer-spam";

export const MAX_REFERRER = 255;
/** What a referrer on the site's own host is called beside a page (R411). */
export const THIS_SITE = "This site";

// Second-level labels under which a registrable domain has three labels (`example.co.uk`).
const SECOND_LEVEL = new Set(["co", "com", "org", "net", "gov", "edu", "ac", "or", "ne", "go"]);

/** A host in lower case, without `www.` and a closing dot: the form referrers are stored in. */
export function bareHost(host: string): string {
  return host
    .toLowerCase()
    .replace(/\.+$/, "")
    .replace(/^www\./, "");
}

/** The lower-case host of an http(s) address without `www.`; null for anything else. */
export function referrerHost(raw: string | null | undefined): string | null {
  if (raw == null) return null;
  const text = raw.trim();
  // An empty text fails to parse below.
  if (text.length > 2048) return null;
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    return null;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return null;
  const host = bareHost(url.hostname);
  return host === "" ? null : host;
}

/** The Android package of an `android-app://` referrer, lower case; null for anything else. */
export function androidPackage(raw: string | null | undefined): string | null {
  if (raw == null) return null;
  const m = /^android-app:\/\/([a-z0-9_.]+)(?:[/?#]|$)/i.exec(raw.trim());
  return m?.[1] === undefined ? null : m[1].toLowerCase();
}

/** The registrable domain, without a public suffix list: the last two labels, three under `co.uk`-like. */
export function registrableDomain(host: string): string {
  const labels = bareHost(host).split(".");
  const last = labels[labels.length - 1] ?? "";
  const second = labels[labels.length - 2] ?? "";
  const take = last.length === 2 && SECOND_LEVEL.has(second) ? 3 : 2;
  return labels.slice(-take).join(".");
}

function onList(host: string, entry: string): boolean {
  return host === entry || host.endsWith(`.${entry}`);
}

/** R14a: the referrer host is on the fixed spam list. */
export function isSpamReferrer(raw: string | null | undefined): boolean {
  const host = referrerHost(raw);
  return host !== null && SPAM_REFERRERS.some((entry) => onList(host, entry));
}

/**
 * R17: the name a referrer is stored under, or null for none. `siteHost` is the host the hit is
 * for; `siteHosts` are all listed sites. The own host, and another listed site only when it
 * shares the registrable domain, count as none.
 */
export function classifyReferrer(
  raw: string | null | undefined,
  siteHost: string,
  siteHosts: readonly string[],
): string | null {
  const pkg = androidPackage(raw);
  if (pkg !== null) {
    return REFERRER_GROUPS.find((g) => g.packages?.includes(pkg))?.name ?? pkg;
  }
  const host = referrerHost(raw);
  if (host === null) return null;
  const own = bareHost(siteHost);
  if (host === own) return null;
  const sameDomain = registrableDomain(host) === registrableDomain(own);
  if (sameDomain && siteHosts.some((h) => bareHost(h) === host)) return null;
  for (const group of REFERRER_GROUPS) {
    if (group.hosts.some((entry) => onList(host, entry)) || group.patterns?.test(host) === true) {
      return group.name;
    }
  }
  return host.slice(0, MAX_REFERRER);
}

/**
 * R411: the name a referrer is paired with a page under, or null for none. Unlike in the site's own
 * list, the site's own host and every other listed site have a name.
 */
export function pairReferrer(
  raw: string | null | undefined,
  siteHost: string,
  siteHosts: readonly string[],
): string | null {
  const host = referrerHost(raw);
  if (host !== null) {
    if (host === bareHost(siteHost)) return THIS_SITE;
    const listed = siteHosts.find((h) => bareHost(h) === host);
    if (listed !== undefined) return listed;
  }
  return classifyReferrer(raw, siteHost, siteHosts);
}
