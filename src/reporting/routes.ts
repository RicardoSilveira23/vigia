// The dashboard's addresses: what a request path names, and the links to each screen.
// Plain functions, no I/O.
import { isRangeLength, maxBack } from "./dates";
import type { RangeChoice } from "./queries";

export type Route =
  | { readonly screen: "home" }
  | { readonly screen: "site"; readonly host: string }
  | { readonly screen: "page"; readonly host: string; readonly path: string }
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

/** The screen a path names; "none" for anything else (404). */
export function route(pathname: string): Route {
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
  if (parts.length === 3) return { screen: "site", host };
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

/** A page's screen; the root page "/" is `/sites/<host>/pages/`. */
export function pageHref(host: string, path: string, choice: RangeChoice = DEFAULT_RANGE): string {
  const segments = path.split("/").slice(1).map(encodeURIComponent).join("/");
  return `/sites/${encodeURIComponent(host)}/pages/${segments}${rangeQuery(choice)}`;
}
