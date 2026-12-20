// Adding and removing a site (R49, R50): the hostname rule is a plain function; `addSite` and
// `removeSite` write through the store. Ingest owns every write, so the dashboard goes through here.
import { type Site, STORE_SITE_LISTED, type Store, StoreError } from "../store";

/** The most sites one instance counts. */
export const MAX_SITES = 50;

const LABEL = "[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?";
/** Two or more labels; the last is letters, or an IDN label in its ASCII form. */
const HOSTNAME = new RegExp(`^(?=.{1,253}$)(?:${LABEL}\\.)+(?:[a-z]{2,63}|xn--[a-z0-9-]{1,59})$`);
const SCHEME = /^[a-z][a-z0-9+.-]*:\/\//;
const IPV4 = /^\d{1,3}(?:\.\d{1,3}){3}(?::\d*)?$/;
const PORT = /^([^:]+):\d*$/;

export const EXAMPLE_HOST = "blog.example.com";

export type HostCheck =
  | { readonly ok: true; readonly host: string }
  | { readonly ok: false; readonly error: string };

const refuse = (error: string): HostCheck => ({ ok: false, error });

/**
 * The hostname typed into Add site, lower-cased, or the reason it is refused. A message may repeat
 * a part of the input only when that part is itself a valid hostname.
 */
export function checkHost(input: string): HostCheck {
  const text = input.trim().toLowerCase();
  if (text === "") return refuse(`Enter the site’s hostname, like ${EXAMPLE_HOST}.`);
  if (SCHEME.test(text) || /[/?#\s\\]/.test(text)) {
    const bare = text.replace(SCHEME, "").split(/[/?#\s\\]/)[0] ?? "";
    return HOSTNAME.test(bare)
      ? refuse(`Use the hostname only, without https:// or a path: ${bare}`)
      : refuse(`Use the hostname only, like ${EXAMPLE_HOST}.`);
  }
  if (IPV4.test(text) || text.startsWith("[") || (text.match(/:/g) ?? []).length > 1) {
    return refuse(`Use a hostname, not an IP address, like ${EXAMPLE_HOST}.`);
  }
  const port = PORT.exec(text);
  if (port !== null) {
    const bare = port[1] ?? "";
    return HOSTNAME.test(bare)
      ? refuse(`Use the hostname without a port: ${bare}`)
      : refuse(`Use the hostname only, like ${EXAMPLE_HOST}.`);
  }
  if (!HOSTNAME.test(text)) {
    return refuse(
      `That is not a hostname. Use letters, digits, dots and hyphens, like ${EXAMPLE_HOST}.`,
    );
  }
  return { ok: true, host: text };
}

export type AddResult =
  | { readonly ok: true; readonly site: Site }
  | { readonly ok: false; readonly error: string };

/** Adds the site the input names, or says why not: a refused name, a listed one, or 50 sites. */
export function addSite(store: Store, input: string, now: number): AddResult {
  const check = checkHost(input);
  if (!check.ok) return check;
  const sites = store.sites();
  const listed = (): AddResult => ({ ok: false, error: `${check.host} is already added.` });
  if (sites.some((s) => s.host === check.host)) return listed();
  if (sites.length >= MAX_SITES) {
    return {
      ok: false,
      error: `Vigia counts at most ${MAX_SITES} sites. Remove one to add another.`,
    };
  }
  try {
    return { ok: true, site: store.addSite(check.host, now) };
  } catch (error) {
    if (error instanceof StoreError && error.code === STORE_SITE_LISTED) return listed();
    throw error;
  }
}

/**
 * Removes the site the host names, with its counts and titles (R50); false when no such site is
 * listed. Its hits are dropped from then on, as hits of an unknown site.
 */
export function removeSite(store: Store, host: string): boolean {
  const site = store.sites().find((s) => s.host === host);
  return site === undefined ? false : store.removeSite(site.id);
}
