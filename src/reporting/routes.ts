// The dashboard's addresses: what a request path names, and the links to each screen.
// Plain functions, no I/O.
import { PAIR_KINDS, type PairKind } from "../store";
import { isRangeLength, maxBack } from "./dates";
import type { RangeChoice } from "./queries";

/** The name a site goes by in an address; null for all sites. */
export type Scope = string | null;

export type Route =
  | { readonly screen: "home" }
  | { readonly screen: "sources"; readonly host: Scope }
  | { readonly screen: "pages"; readonly host: Scope }
  | { readonly screen: "settings" }
  | { readonly screen: "sites" }
  | { readonly screen: "site"; readonly host: string }
  | { readonly screen: "site-settings"; readonly host: string }
  | { readonly screen: "marks"; readonly host: string }
  | { readonly screen: "remove"; readonly host: string }
  | { readonly screen: "page"; readonly host: string; readonly path: string }
  | {
      readonly screen: "source";
      readonly host: Scope;
      readonly kind: PairKind;
      /** The source as listed: Direct for no referrer, a country by its code. */
      readonly name: string;
      /** The page whose lists led here; null when the site's did, or the lists over all sites. */
      readonly from: string | null;
    }
  | { readonly screen: "add" }
  | { readonly screen: "snippet"; readonly host: string }
  | { readonly screen: "none" };

/** How Overview sorts its sites (R521): by visits, by change, or by name. */
export type Order = "most" | "change" | "name";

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

const NONE = { screen: "none" } as const;

/** What the host of an address names, or no screen when it is not a host. */
function ofHost(segment: string | undefined, screen: (host: string) => Route): Route {
  const host = decode(segment ?? "");
  return host === null || !HOST.test(host) ? NONE : screen(host);
}

/** Sources or Pages, of the site in `?site=` or of all: one that is not a host names no screen. */
function ofScope(params: URLSearchParams, screen: (host: Scope) => Route): Route {
  if (!params.has("site")) return screen(null);
  const host = single(params, "site");
  return host === null || !HOST.test(host) ? NONE : screen(host);
}

/** One source, of a site or over all; the name is in the query. */
function ofSource(host: Scope, segment: string | undefined, params: URLSearchParams): Route {
  const kind = PAIR_KINDS.find((k) => k === segment);
  const name = single(params, "name");
  if (kind === undefined || name === null) return NONE;
  const from = host === null ? null : single(params, "page");
  return { screen: "source", host, kind, name, from: from?.startsWith("/") ? from : null };
}

/** What stands under a site's address. */
function underSite(host: string, rest: readonly string[], params: URLSearchParams): Route {
  const [first, ...more] = rest;
  if (first === "pages") {
    const segments = more.map(decode);
    if (segments.some((s) => s === null)) return NONE;
    return { screen: "page", host, path: `/${segments.join("/")}` };
  }
  if (more.length > 0) return NONE;
  if (first === "settings") return { screen: "site-settings", host };
  // Where the forms of a note and of a removal post to (R421, R50): asked for, they show the form.
  if (first === "marks" || first === "remove") return { screen: first, host };
  return ofSource(host, first, params);
}

/** The screen an address names; "none" for anything else (404). */
export function route(pathname: string, params = new URLSearchParams()): Route {
  const [, first, second, ...rest] = pathname.split("/");
  if (second === undefined) {
    switch (first) {
      case "":
        return { screen: "home" };
      case "sources":
      case "pages":
        return ofScope(params, (host) => ({ screen: first, host }));
      case "sites":
      case "settings":
      case "add":
        return { screen: first };
      default:
        return NONE;
    }
  }
  if (first === "sources") return rest.length > 0 ? NONE : ofSource(null, second, params);
  if (first === "add")
    return second !== "snippet" || rest.length !== 1
      ? NONE
      : ofHost(rest[0], (host) => ({ screen: "snippet", host }));
  if (first !== "sites") return NONE;
  return ofHost(second, (host) =>
    rest.length === 0 ? { screen: "site", host } : underSite(host, rest, params),
  );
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

/** The order in `?order=`; one that is not known is left out of account (R502b). */
export function orderOf(params: URLSearchParams): Order {
  const order = params.get("order");
  return order === "change" || order === "name" ? order : "most";
}

/** An address with its query: what names the screen, then the range unless it is the default. */
function address(
  path: string,
  choice: RangeChoice = DEFAULT_RANGE,
  names: Readonly<Record<string, string | null>> = {},
): string {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(names)) if (value !== null) query.set(key, value);
  if (choice.length !== DEFAULT_RANGE.length) query.set("r", choice.length);
  if ((choice.back ?? 0) > 0) query.set("back", String(choice.back));
  return query.size === 0 ? path : `${path}?${query}`;
}

const sitePath = (host: string) => `/sites/${encodeURIComponent(host)}`;

/** Overview over all sites. */
export const homeHref = (choice?: RangeChoice, order: Order = "most") =>
  address("/", choice, { order: order === "most" ? null : order });
/** Overview of one site: its screen. */
export const siteHref = (host: string, choice?: RangeChoice) => address(sitePath(host), choice);
/** Sources and Pages, of one site or of all (R502). */
export const sourcesHref = (host: Scope, choice?: RangeChoice) =>
  address("/sources", choice, { site: host });
export const pagesHref = (host: Scope, choice?: RangeChoice) =>
  address("/pages", choice, { site: host });

/** The list of sites as a page. */
export const sitesHref = (choice?: RangeChoice) => address("/sites", choice);
export const SETTINGS_HREF = "/settings";
export const siteSettingsHref = (host: string) => `${sitePath(host)}/settings`;
/** The question before a removal, and where its form posts (R50). */
export const removeHref = (host: string) => `${sitePath(host)}/remove`;

export const ADD_HREF = "/add";
/** The step after adding a site: its snippet to copy. */
export const snippetHref = (host: string) => `/add/snippet/${encodeURIComponent(host)}`;

/** The form of a note, and where it posts; and where a note is taken away. The range rides along. */
export const marksHref = (host: string, choice?: RangeChoice) =>
  address(`${sitePath(host)}/marks`, choice);
export const unmarkHref = (host: string, choice?: RangeChoice) =>
  address(`${sitePath(host)}/marks/remove`, choice);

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
export function pageHref(host: string, path: string, choice?: RangeChoice): string {
  const segments = path.split("/").slice(1).map(encodeURIComponent).join("/");
  return address(`${sitePath(host)}/pages/${segments}`, choice);
}

/**
 * A source's screen, of one site or over all. The name is outside input: it travels as a query value,
 * never as a part of the path (R415). `from` is the page whose lists lead here, for the way back.
 */
export function sourceHref(
  host: Scope,
  kind: PairKind,
  name: string,
  choice?: RangeChoice,
  from: string | null = null,
): string {
  const path = host === null ? `/sources/${kind}` : `${sitePath(host)}/${kind}`;
  return address(path, choice, { name, page: from });
}
