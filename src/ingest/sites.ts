// Adding and removing a site (R49, R50, R545): the hostname rule is a plain function; `addSite` and
// `removeSite` write through the store. Ingest owns every write, so the dashboard goes through here.
import { type Site, STORE_SITE_LISTED, type Store, StoreError } from "../store";

/** The most sites one instance counts. */
export const MAX_SITES = 50;

const LABEL = "[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?";
/** Two or more labels; the last is letters, or an IDN label in its ASCII form. */
const HOSTNAME = new RegExp(`^(?=.{1,253}$)(?:${LABEL}\\.)+(?:[a-z]{2,63}|xn--[a-z0-9-]{1,59})$`);
/** What a pasted address holds before its host, and from where the host ends (R545). */
const SCHEME = /^(?:[a-z][a-z0-9+.-]*:)?\/\//;
const AFTER_HOST = /[/\\?#].*$/s;

const NOTHING_TYPED = "Type the address of the site first.";
const NOT_AN_ADDRESS = "That is not an address. Try blog.example.com.";
const ALREADY_COUNTED = "This site is already counted.";

export type HostCheck =
  { readonly ok: true; readonly host: string } | { readonly ok: false; readonly error: string };

/**
 * The hostname in what was typed or pasted into Add site, lower-cased, or the reason it is refused.
 * The scheme, path, query and fragment are taken off (R545); what is left has to be a DNS hostname
 * (R49), so a port, a user part and an IP address are refused. A reason never repeats the input.
 */
export function checkHost(input: string): HostCheck {
  const text = input.trim().toLowerCase();
  if (text === "") return { ok: false, error: NOTHING_TYPED };
  const host = text.replace(SCHEME, "").replace(AFTER_HOST, "");
  return HOSTNAME.test(host) ? { ok: true, host } : { ok: false, error: NOT_AN_ADDRESS };
}

export type AddResult =
  { readonly ok: true; readonly site: Site } | { readonly ok: false; readonly error: string };

/** Adds the site the input names, or says why not: a refused name, a listed one, or 50 sites. */
export function addSite(store: Store, input: string, now: number): AddResult {
  const check = checkHost(input);
  if (!check.ok) return check;
  const sites = store.sites();
  const listed = (): AddResult => ({ ok: false, error: ALREADY_COUNTED });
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
