// Plain functions: no I/O. Host, route and query rules (R50, R54).

import { CHECK_IDS, type CheckId } from "./checks";
import { isUnsafeChar } from "./escape";

/**
 * The host of a Host header, lowercased and without its port, or undefined when the header is
 * missing, empty or malformed. `[::1]:8787` gives `::1`. A trailing dot is kept, so it does not match.
 */
export function normalizeHost(header: string | null): string | undefined {
  if (header === null) return undefined;
  const value = header.trim().toLowerCase();
  if (value === "" || value.length > 300) return undefined;
  let host: string;
  let port: string | undefined;
  if (value.startsWith("[")) {
    const end = value.indexOf("]");
    if (end < 0) return undefined;
    host = value.slice(1, end);
    if (!host.includes(":")) return undefined;
    const rest = value.slice(end + 1);
    if (rest !== "" && !rest.startsWith(":")) return undefined;
    port = rest === "" ? undefined : rest.slice(1);
  } else {
    const colon = value.indexOf(":");
    host = colon < 0 ? value : value.slice(0, colon);
    port = colon < 0 ? undefined : value.slice(colon + 1);
  }
  if (host === "") return undefined;
  if (port !== undefined && (!/^[0-9]{1,5}$/.test(port) || Number(port) > 65535)) return undefined;
  return host;
}

/** R50: true when the Host header names one of the allowed hosts exactly. */
export function isAllowedHost(header: string | null, allowed: readonly string[]): boolean {
  const host = normalizeHost(header);
  return host !== undefined && allowed.some((entry) => entry.toLowerCase() === host);
}

export type Route =
  | { readonly kind: "overview" }
  | { readonly kind: "status" }
  | { readonly kind: "health" }
  | { readonly kind: "theme" }
  | { readonly kind: "chart" }
  | { readonly kind: "asset"; readonly name: "css" | "script" }
  | { readonly kind: "file"; readonly path: string }
  | { readonly kind: "site"; readonly host: string }
  | { readonly kind: "notFound" };

/** The shape of a hashed font or icon address: a name, 8 hex digits of its hash and its type. */
const HASHED_FILE = /^\/assets\/[a-z0-9-]+\.[0-9a-f]{8}\.(?:woff2|svg|png)$/;

/** Routes on the exact path. A site segment is decoded once; whether it is a site is checked later. */
export function matchRoute(pathname: string): Route {
  if (pathname === "/") return { kind: "overview" };
  if (pathname === "/status") return { kind: "status" };
  if (pathname === "/health") return { kind: "health" };
  if (pathname === "/theme") return { kind: "theme" };
  if (pathname === "/chart") return { kind: "chart" };
  if (pathname === "/assets/vigia.css") return { kind: "asset", name: "css" };
  if (pathname === "/assets/vigia.js") return { kind: "asset", name: "script" };
  // R376, R370: a font or an icon answers at its hashed address only; the handler looks it up.
  if (HASHED_FILE.test(pathname)) return { kind: "file", path: pathname };
  const prefix = "/site/";
  if (pathname.startsWith(prefix)) {
    const segment = pathname.slice(prefix.length);
    if (segment === "" || segment.length > 600 || segment.includes("/")) {
      return { kind: "notFound" };
    }
    try {
      return { kind: "site", host: decodeURIComponent(segment) };
    } catch {
      return { kind: "notFound" };
    }
  }
  return { kind: "notFound" };
}

export const RANGES = ["24h", "7d", "30d", "90d", "12m", "all", "custom"] as const;
export type RangeName = (typeof RANGES)[number];
export const DEFAULT_RANGE: RangeName = "30d";

/** R151: a site has three tabs; an address that names `visitors` is redirected to Traffic by the handler. */
export const TABS = ["traffic", "pages", "health"] as const;
export type TabName = (typeof TABS)[number];
export const DEFAULT_TAB: TabName = "traffic";

/** R54, R157: the measure of the Traffic chart, as the address writes it. */
export const MEASURES = ["visits", "views", "speed", "notfound"] as const;
export type MeasureName = (typeof MEASURES)[number];
export const DEFAULT_MEASURE: MeasureName = "visits";

/** R159: the buckets of the Traffic chart for counts, as the address writes them. */
export const GRAINS = ["day", "hour"] as const;
export type GrainName = (typeof GRAINS)[number];
export const DEFAULT_GRAIN: GrainName = "day";

export type QueryParameter =
  | "range"
  | "from"
  | "to"
  | "end"
  | "tab"
  | "measure"
  | "grain"
  | "check"
  | "page"
  | "order"
  | "more"
  | "filter";

/** R165: the Pages list is ordered by page views unless the address says `order=changed`. */
export type PageOrder = "changed";

/** R54: a path is at most this long. */
export const MAX_PAGE_LENGTH = 1024;

export type Query =
  | {
      readonly ok: true;
      readonly range: RangeName;
      /** `YYYY-MM-DD`, set with `to` for a custom range only. */
      readonly from: string | undefined;
      readonly to: string | undefined;
      /** `YYYY-MM-DD`, the last UTC day of a named range other than `all` (R31); before the current day. */
      readonly end: string | undefined;
      /** The tab of a site page; `traffic` when the address names none. */
      readonly tab: TabName;
      /** The measure of the Traffic chart; `visits` when the address names none or an unknown one. */
      readonly measure: MeasureName;
      /** R159: the buckets of the Traffic chart; `day` when the address names none or an unknown one. */
      readonly grain: GrainName;
      /** R352: the check the Health band shows; undefined reads as the worst one. */
      readonly check?: CheckId | undefined;
      /** R68: the path a site page is narrowed to; Traffic tab only, and not with a measure. */
      readonly page: string | undefined;
      /** R165: the order of the Pages list; undefined is most viewed first. */
      readonly order?: PageOrder | undefined;
      /** R287: `more=1` asks for every row of the Pages list, not the first ten. */
      readonly more?: boolean | undefined;
      /** R287: the text the Pages list is narrowed to, trimmed; undefined when the address has none. */
      readonly filter?: string | undefined;
    }
  | { readonly ok: false; readonly parameter: QueryParameter };

const MAX_VALUE_LENGTH = 32;
const DATE = /^([0-9]{4})-([0-9]{2})-([0-9]{2})$/;

/** True for a real calendar date written `YYYY-MM-DD`. */
export function isCalendarDate(value: string): boolean {
  const match = DATE.exec(value);
  if (match === null) return false;
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const date = new Date(Date.UTC(year, month - 1, day));
  return (
    date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day
  );
}

/** True for a path as `page` writes it: a leading `/`, at most 1024 characters, no control character. */
export function isPagePath(value: string): boolean {
  if (!value.startsWith("/") || value.length > MAX_PAGE_LENGTH) return false;
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    // Exactly what the escaper would replace, so a path reads the same in a page and in a field.
    if (isUnsafeChar(code)) return false;
  }
  return true;
}

function isTab(value: string): value is TabName {
  return (TABS as readonly string[]).includes(value);
}

function isMeasure(value: string): value is MeasureName {
  return (MEASURES as readonly string[]).includes(value);
}

function isGrain(value: string): value is GrainName {
  return (GRAINS as readonly string[]).includes(value);
}

function isCheck(value: string): value is CheckId {
  return (CHECK_IDS as readonly string[]).includes(value);
}

function isRange(value: string): value is RangeName {
  return (RANGES as readonly string[]).includes(value);
}

/**
 * R54: the parameter that is not valid is named by its fixed name, never by its value. Order:
 * duplicates, then `range`, `from`, `to`, `end`, `tab`, `page`, `order`, `more`, `filter`. Other parameters are ignored. An unknown
 * `measure` or `grain` is not an error: it reads as the default, visits and per day.
 * `end` must be before the current UTC day, which `now` says; without `now` only its form is checked.
 */
export function parseQuery(params: URLSearchParams, now?: Date): Query {
  for (const name of [
    "range",
    "from",
    "to",
    "end",
    "tab",
    "measure",
    "grain",
    "check",
    "page",
    "order",
    "more",
    "filter",
  ] as const) {
    if (params.getAll(name).length > 1) return { ok: false, parameter: name };
  }
  const dates = parseRange(params);
  if (!dates.ok) return dates;
  const end = params.get("end") ?? undefined;
  if (end !== undefined) {
    // Only a named range other than `all` has an end day.
    if (dates.range === "all" || dates.range === "custom") return { ok: false, parameter: "end" };
    if (end.length > MAX_VALUE_LENGTH || !isCalendarDate(end)) {
      return { ok: false, parameter: "end" };
    }
    if (now !== undefined && end >= now.toISOString().slice(0, 10)) {
      return { ok: false, parameter: "end" };
    }
  }
  const tab = params.get("tab") ?? DEFAULT_TAB;
  if (tab.length > MAX_VALUE_LENGTH || !isTab(tab)) return { ok: false, parameter: "tab" };
  const named = params.get("measure") ?? DEFAULT_MEASURE;
  const measure = named.length <= MAX_VALUE_LENGTH && isMeasure(named) ? named : DEFAULT_MEASURE;
  const grained = params.get("grain") ?? DEFAULT_GRAIN;
  const grain = grained.length <= MAX_VALUE_LENGTH && isGrain(grained) ? grained : DEFAULT_GRAIN;
  // R352: a name that is unknown reads as the worst check, not as an error; Good and unmeasured ones are told apart when read.
  const asked = params.get("check") ?? undefined;
  const check = asked !== undefined && isCheck(asked) ? asked : undefined;
  const page = params.get("page") ?? undefined;
  // R54: a path narrows the Traffic tab; another tab, or a measure, is not allowed with it.
  if (page !== undefined && (!isPagePath(page) || tab !== DEFAULT_TAB || params.has("measure"))) {
    return { ok: false, parameter: "page" };
  }
  // R165: only the value that changes the order is written; it belongs to the Pages tab.
  const order = params.get("order") ?? undefined;
  if (order !== undefined && (order !== "changed" || tab !== "pages")) {
    return { ok: false, parameter: "order" };
  }
  // R287: the rest of the Pages list, and the text that narrows it; both belong to that tab.
  const more = params.get("more") ?? undefined;
  if (more !== undefined && (more !== "1" || tab !== "pages")) {
    return { ok: false, parameter: "more" };
  }
  const typed = params.get("filter") ?? undefined;
  if (typed !== undefined && (typed.length > MAX_PAGE_LENGTH || tab !== "pages")) {
    return { ok: false, parameter: "filter" };
  }
  const filter = typed === undefined || typed.trim() === "" ? undefined : typed.trim();
  return {
    ...dates,
    end,
    tab,
    measure,
    grain,
    check,
    page,
    order,
    more: more === undefined ? undefined : true,
    filter,
  };
}

type RangeQuery =
  | Omit<
      Extract<Query, { ok: true }>,
      "end" | "tab" | "measure" | "grain" | "check" | "page" | "order" | "more" | "filter"
    >
  | { readonly ok: false; readonly parameter: QueryParameter };

function parseRange(params: URLSearchParams): RangeQuery {
  const get = (name: QueryParameter): string | undefined => {
    const value = params.get(name);
    return value === null ? undefined : value.slice(0, MAX_VALUE_LENGTH + 1);
  };
  const [range, from, to] = [get("range"), get("from"), get("to")];
  if (range !== undefined && (range.length > MAX_VALUE_LENGTH || !isRange(range))) {
    return { ok: false, parameter: "range" };
  }
  if (from === undefined && to === undefined) {
    // A custom range cannot do without its dates.
    if (range === "custom") return { ok: false, parameter: "from" };
    return { ok: true, range: range ?? DEFAULT_RANGE, from: undefined, to: undefined };
  }
  if (from === undefined) return { ok: false, parameter: "from" };
  if (to === undefined) return { ok: false, parameter: "to" };
  if (from.length > MAX_VALUE_LENGTH || !isCalendarDate(from)) {
    return { ok: false, parameter: "from" };
  }
  if (to.length > MAX_VALUE_LENGTH || !isCalendarDate(to)) return { ok: false, parameter: "to" };
  if (range !== undefined && range !== "custom") return { ok: false, parameter: "range" };
  if (to < from) return { ok: false, parameter: "to" };
  return { ok: true, range: "custom", from, to };
}
