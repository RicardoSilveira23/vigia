// The dashboard's addresses: what a request path names, and the links to each screen.
// Plain functions, no I/O.
import { PAIR_KINDS, type PairKind } from "../store";
import { isRangeLength, maxBack } from "./dates";
import type { RangeChoice } from "./queries";

export type Route =
  | { readonly screen: "home" }
  | { readonly screen: "site"; readonly host: string }
  | { readonly screen: "page"; readonly host: string; readonly path: string }
  | {
      readonly screen: "source";
      readonly host: string;
      readonly kind: PairKind;
      /** The source as listed: Direct for no referrer, a country by its code. */
      readonly name: string;
      /** The page whose lists led here; null when the site's did. */
      readonly from: string | null;
    }
  | { readonly screen: "add" }
  | { readonly screen: "snippet"; readonly host: string }
  | { readonly screen: "none" };

export const DEFAULT_RANGE: Required<RangeChoice> = { length: "30d", back: 0 };
/** The furthest a range may be stepped back at any length; past it the query is ignored. */
export const MAX_BACK = 9999;

const HOST = /^[a-z0-9](?:[a-z0-9.-]{0,251}[a-z0-9])?$/;

function decode(segment: string): string | null {
  try {
    return decodeURIComponent(segment);
  } catch {
    return null;
  }
}

/** A parameter given exactly once and not empty; null otherwise. */
function single(params: URLSearchParams, key: string): string | null {
  const values = params.getAll(key);
  return values.length === 1 && values[0] !== "" ? (values[0] ?? null) : null;
}

/** The screen an address names; "none" for anything else (404). Only a source reads the query. */
export function route(pathname: string, params = new URLSearchParams()): Route {
  if (pathname === "/") return { screen: "home" };
  if (pathname === "/add") return { screen: "add" };
  const parts = pathname.split("/");
  if (parts[1] === "add") {
    if (parts[2] !== "snippet" || parts.length !== 4) return { screen: "none" };
    const host = decode(parts[3] ?? "");
    return host === null || !HOST.test(host) ? { screen: "none" } : { screen: "snippet", host };
  }
  if (parts[1] !== "sites" || parts.length < 3) return { screen: "none" };
  const host = decode(parts[2] ?? "");
  if (host === null || !HOST.test(host)) return { screen: "none" };
  // The address the form of marked days posts to (R421): asked for, it is the site's screen.
  if (parts.length === 3 || (parts.length === 4 && parts[3] === "marks"))
    return { screen: "site", host };
  const kind = PAIR_KINDS.find((k) => k === parts[3]);
  if (kind !== undefined) {
    const name = single(params, "name");
    if (parts.length !== 4 || name === null) return { screen: "none" };
    const from = single(params, "page");
    return { screen: "source", host, kind, name, from: from?.startsWith("/") ? from : null };
  }
  if (parts[3] !== "pages") return { screen: "none" };
  const rest = parts.slice(4).map(decode);
  if (rest.some((s) => s === null)) return { screen: "none" };
  const path = `/${rest.join("/")}`;
  return { screen: "page", host, path };
}

/**
 * The range in `?r=7d|30d|12m&back=N` on `today`; a missing or wrong value gives the default. A
 * `back` past `maxBack` for the length (its range or the one before would start before
 * 1970) is wrong too.
 */
export function rangeOf(params: URLSearchParams, today: string): Required<RangeChoice> {
  const r = params.get("r") ?? "";
  const length = isRangeLength(r) ? r : DEFAULT_RANGE.length;
  const back = params.get("back") ?? "";
  const n = Number(back);
  const ok = /^[0-9]{1,4}$/.test(back) && n <= MAX_BACK && n <= maxBack(length, today);
  return { length, back: ok ? n : DEFAULT_RANGE.back };
}

/** The query that keeps a range across links; empty for the default. */
export function rangeQuery(choice: RangeChoice): string {
  const q: string[] = [];
  if (choice.length !== DEFAULT_RANGE.length) q.push(`r=${choice.length}`);
  if ((choice.back ?? 0) > 0) q.push(`back=${choice.back}`);
  return q.length === 0 ? "" : `?${q.join("&")}`;
}

export const homeHref = (choice: RangeChoice = DEFAULT_RANGE) => `/${rangeQuery(choice)}`;
export const ADD_HREF = "/add";

/** The step after adding a site: its snippet to copy. */
export const snippetHref = (host: string) => `/add/snippet/${encodeURIComponent(host)}`;

export function siteHref(host: string, choice: RangeChoice = DEFAULT_RANGE): string {
  return `/sites/${encodeURIComponent(host)}${rangeQuery(choice)}`;
}

/** Where a day of the site is marked, and where a mark is taken away; the range rides along. */
export const marksHref = (host: string, choice: RangeChoice) =>
  `/sites/${encodeURIComponent(host)}/marks${rangeQuery(choice)}`;
export const unmarkHref = (host: string, choice: RangeChoice) =>
  `/sites/${encodeURIComponent(host)}/marks/remove${rangeQuery(choice)}`;

/** What a post to a site's address asks for, and the site's host; null when it is no such address. */
export function siteAction(
  pathname: string,
): { readonly host: string; readonly action: "remove" | "mark" | "unmark" } | null {
  const m = /^\/sites\/([^/]+)\/(remove|marks|marks\/remove)$/.exec(pathname);
  const host = m === null ? null : decode(m[1] ?? "");
  if (m === null || host === null) return null;
  const action = m[2] === "remove" ? "remove" : m[2] === "marks" ? "mark" : "unmark";
  return { host, action };
}

/** A page's screen; the root page "/" is `/sites/<host>/pages/`. */
export function pageHref(host: string, path: string, choice: RangeChoice = DEFAULT_RANGE): string {
  const segments = path.split("/").slice(1).map(encodeURIComponent).join("/");
  return `/sites/${encodeURIComponent(host)}/pages/${segments}${rangeQuery(choice)}`;
}

/**
 * A source's screen. The name is outside input: it travels as a query value, never as a part of the
 * path (R415). `from` is the page whose lists lead here, for the way back.
 */
export function sourceHref(
  host: string,
  kind: PairKind,
  name: string,
  choice: RangeChoice = DEFAULT_RANGE,
  from: string | null = null,
): string {
  const query = new URLSearchParams({ name, ...(from === null ? {} : { page: from }) });
  const range = rangeQuery(choice).replace("?", "&");
  return `/sites/${encodeURIComponent(host)}/${kind}?${query}${range}`;
}
