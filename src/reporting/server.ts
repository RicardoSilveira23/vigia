// The dashboard listener: server-rendered screens, the dashboard's own files and /health.
// Bound to loopback unless a setting says otherwise (R48); every page carries a content security
// policy with no inline script (R52); a request that changes state must come from the
// dashboard's own origin (R51).
import { brotliCompressSync, constants, gzipSync } from "node:zlib";
import type { Server } from "bun";
import type { Logger } from "../errors/logger";
import type { Health } from "../health/health";
import { markDay, unmarkDay } from "../ingest/marks";
import { pickEncoding } from "../ingest/script";
import { addSite, removeSite } from "../ingest/sites";
import type { Store } from "../store";
import type { AddForm } from "./add";
import { todayIn } from "./dates";
import {
  DEVICE_HEADER,
  deviceState,
  fieldsOf,
  NOTIFICATIONS,
  type NotificationAction,
  notificationAction,
  notify,
  type Reply,
} from "./notifications";
import {
  ADD_HREF,
  homeHref,
  orderOf,
  rangeOf,
  route,
  siteAction,
  siteHref,
  snippetHref,
} from "./routes";
import { renderMissing, renderScreen, waitsAt } from "./screens";
import type { MarkForm } from "./screens/marks";
import { type Asset, loadAssets } from "./ui/assets";

export const CONTENT_SECURITY_POLICY = [
  "default-src 'none'",
  "script-src 'self'",
  "style-src 'self'",
  "img-src 'self'",
  "font-src 'self'",
  "connect-src 'self'",
  "manifest-src 'self'",
  "worker-src 'self'",
  "form-action 'self'",
  "base-uri 'none'",
  "frame-ancestors 'none'",
].join("; ");

/** Sent with every answer of the dashboard listener. */
export const SECURITY_HEADERS: Readonly<Record<string, string>> = {
  "content-security-policy": CONTENT_SECURITY_POLICY,
  "x-content-type-options": "nosniff",
  "referrer-policy": "no-referrer",
  "x-frame-options": "DENY",
  "cross-origin-opener-policy": "same-origin",
  "cross-origin-resource-policy": "same-origin",
};

export interface DashboardDeps {
  readonly store: Store;
  readonly timeZone: string;
  /** Epoch milliseconds; the preview fixes it so figures stay put. */
  readonly now: () => number;
  readonly health: Health;
  readonly log: Logger;
  /** The seeded preview: "Sample data" shows in the side list. */
  readonly preview?: boolean;
  /** The bound address, answered as a Host besides the loopback names. */
  readonly address?: string;
  /** Names a reverse proxy sends the dashboard under (VIGIA_DASHBOARD_HOSTS). */
  readonly proxyHosts?: readonly string[];
  /** Origin the snippet loads count.js from (VIGIA_INGEST_ORIGIN). */
  readonly ingestOrigin: string;
  /** Whether a push contact is set (VIGIA_PUSH_CONTACT): without one no device is added (R452). */
  readonly pushContact?: boolean;
}

/** The largest form body read: room for a note of 60 emoji, each up to 41 bytes, three times that sent. */
export const MAX_FORM_BYTES = 8192;

/** Names the dashboard answers to whatever the settings say. */
export const LOOPBACK_HOSTS = ["localhost", "127.0.0.1", "[::1]"] as const;

const NAME = /^[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?$/;
const BRACKETED = /^\[[0-9a-f:.]+\]$/;

/**
 * A Host header or URL host without its port, lower-cased: "[::1]:8081" is "[::1]". Null when it is
 * not a host: a port that is not 1 to 5 digits up to 65535, anything after "]", stray characters.
 */
export function hostName(host: string): string | null {
  const h = host.trim().toLowerCase();
  const m = /^(\[[^\]]*\]|[^:[\]]+)(?::(\d{1,5}))?$/.exec(h);
  if (m === null) return null;
  const [, name = "", port] = m;
  if (port !== undefined && Number(port) > 65535) return null;
  return BRACKETED.test(name) || NAME.test(name) ? name : null;
}

/** The names a request's Host may carry: loopback, the bound address and the proxy names. */
export function allowedHosts(extra: readonly string[] = []): ReadonlySet<string> {
  const names = extra
    .map((h) => (h.includes(":") && !h.startsWith("[") ? `[${h}]` : h))
    .map(hostName)
    .filter((h): h is string => h !== null);
  return new Set([...LOOPBACK_HOSTS, ...names]);
}

/**
 * Against DNS rebinding: a page whose own name was pointed at this address sends that name as
 * its Host, so only the dashboard's own names are answered. "bad" is a missing or garbled Host.
 */
export function hostCheck(req: Request, allowed: ReadonlySet<string>): "ok" | "bad" | "unknown" {
  const host = req.headers.get("host");
  const name = host === null ? null : hostName(host);
  if (name === null) return "bad";
  return allowed.has(name) ? "ok" : "unknown";
}

/**
 * The exact origins a page served under a proxy name may post from: https and http on the name, on
 * the port the Host header carries, or on the scheme's own port when it carries none. No other port.
 */
export function proxyOrigins(proxies: readonly string[], host: string | null): Set<string> {
  const port = host === null ? "" : (/:(\d{1,5})$/.exec(host)?.[1] ?? "");
  const origins = new Set<string>();
  for (const name of proxies) {
    const h = hostName(name);
    if (h === null) continue;
    for (const scheme of ["https", "http"]) {
      const at = port !== "" && hostName(host ?? "") === h ? `:${port}` : "";
      // Through URL, as a browser leaves the scheme's own port out. A name no URL can hold has none.
      const origin = URL.parse(`${scheme}://${h}${at}`)?.origin;
      if (origin !== undefined) origins.add(origin);
    }
  }
  return origins;
}

/**
 * A request that may change state comes from the dashboard's own page (R51), on one of the allowed
 * names. The browser's own mark decides when there is one: only same-origin passes, with an Origin
 * on such a name, or none, or "null" (a form posted under the referrer policy no-referrer).
 * Without the mark, the Origin is this origin or exactly one of a proxy name's (proxyOrigins).
 */
export function sameOrigin(
  req: Request,
  allowed: ReadonlySet<string> = allowedHosts(),
  proxies: readonly string[] = [],
): boolean {
  const site = req.headers.get("sec-fetch-site");
  if (site !== null && site !== "same-origin") return false;
  const origin = req.headers.get("origin");
  if (origin === null || origin === "null") return site !== null;
  let name: string | null;
  try {
    name = hostName(new URL(origin).host);
  } catch {
    return false;
  }
  if (name === null || !allowed.has(name)) return false;
  if (site !== null) return true;
  return (
    origin === new URL(req.url).origin || proxyOrigins(proxies, req.headers.get("host")).has(origin)
  );
}

/**
 * The origin a device says it was added from (R459e), or null when it is not one of the dashboard's:
 * its name must be allowed as in R51, its scheme https, or http on loopback, where alone a browser
 * takes notifications. An Origin the browser sent must say the same.
 */
export function deviceOrigin(
  text: string,
  req: Request,
  allowed: ReadonlySet<string>,
): string | null {
  const url = URL.parse(text);
  if (url === null || url.origin !== text) return null;
  const name = hostName(url.host);
  if (name === null || !allowed.has(name)) return null;
  const local = (LOOPBACK_HOSTS as readonly string[]).includes(name);
  if (url.protocol !== "https:" && !(url.protocol === "http:" && local)) return null;
  const sent = req.headers.get("origin");
  return sent === null || sent === "null" || sent === text ? text : null;
}

type Body = ConstructorParameters<typeof Response>[0];

function answer(body: Body, status: number, headers: Record<string, string> = {}) {
  return new Response(body, { status, headers: { ...SECURITY_HEADERS, ...headers } });
}

/** An address with the asset's own version never changes its body: kept for a year, never asked again. */
const KEEP = "max-age=31536000, immutable";

function serveAsset(req: Request, asset: Asset, version: string | null): Response {
  const headers: Record<string, string> = {
    "content-type": asset.type,
    etag: asset.etag,
    "cache-control": version === asset.version ? KEEP : "no-cache",
  };
  if (asset.encoded !== undefined) headers.vary = "Accept-Encoding";
  if (req.headers.get("if-none-match") === asset.etag) return answer(null, 304, headers);
  const encoding =
    asset.encoded === undefined ? "identity" : pickEncoding(req.headers.get("accept-encoding"));
  if (encoding !== "identity") headers["content-encoding"] = encoding;
  const body = encoding === "identity" ? asset.body : asset.encoded?.[encoding];
  return answer(req.method === "HEAD" ? null : (body ?? asset.body), 200, headers);
}

/** Pages under this many bytes are sent as they are: compressing them saves next to nothing. */
const COMPRESS_FROM = 1024;

/** A page, compressed with what the client accepts (Brotli at a quick level, else gzip). */
function servePage(req: Request, page: string, status: number): Response {
  const headers: Record<string, string> = { ...HTML_HEADERS, vary: "Accept-Encoding" };
  const encoding = pickEncoding(req.headers.get("accept-encoding"));
  if (req.method === "HEAD" || encoding === "identity" || page.length < COMPRESS_FROM) {
    return answer(req.method === "HEAD" ? null : page, status, headers);
  }
  headers["content-encoding"] = encoding;
  const body =
    encoding === "br"
      ? brotliCompressSync(page, { params: { [constants.BROTLI_PARAM_QUALITY]: 5 } })
      : gzipSync(page);
  return answer(new Uint8Array(body), status, headers);
}

const notFound = () => answer("Not found", 404, { "content-type": "text/plain; charset=utf-8" });

/**
 * On every page answer, and on nothing else: it tells a page of the dashboard from what a proxy
 * answers in its place, a sign-in say (R472). `app.js` and `worker.js` read it.
 */
export const PAGE_HEADER = "x-vigia-page";

const HTML_HEADERS = {
  "content-type": "text/html; charset=utf-8",
  "cache-control": "no-store",
  [PAGE_HEADER]: "1",
};

/**
 * The text of a POST, or null when it is too large to come from this dashboard, counted in bytes. A
 * body the listener stops reading (over its limit, sent in chunks without a length) is too large as
 * well.
 */
async function textOf(req: Request): Promise<string | null> {
  const length = Number(req.headers.get("content-length") ?? "0");
  if (length > MAX_FORM_BYTES) return null;
  let bytes: ArrayBuffer;
  try {
    bytes = await req.arrayBuffer();
  } catch {
    return null;
  }
  if (bytes.byteLength > MAX_FORM_BYTES) return null;
  return new TextDecoder().decode(bytes);
}

/** The form fields of a POST, or null when it is too large. */
async function formOf(req: Request): Promise<URLSearchParams | null> {
  const text = await textOf(req);
  return text === null ? null : new URLSearchParams(text);
}

const json = ({ status, body }: Reply) =>
  answer(JSON.stringify(body), status, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
  });

/**
 * On the request of an open screen that waits for a first visit (R546): it is answered with nothing (204)
 * for as long as the page would still say so, and with the page once it came.
 */
export const WAITS_HEADER = "x-vigia-waits";

/** The listener's request handler, without the socket: tests call it directly. */
export function createDashboard(deps: DashboardDeps): (req: Request) => Promise<Response> {
  const assets = loadAssets();
  const proxies = deps.proxyHosts ?? [];
  const allowed = allowedHosts([...(deps.address === undefined ? [] : [deps.address]), ...proxies]);
  const rangeIn = (url: URL, now: number) => rangeOf(url.searchParams, todayIn(now, deps.timeZone));
  type Forms = { readonly addForm?: AddForm; readonly markForm?: MarkForm };
  const contextOf = (url: URL, forms: Forms = {}) => {
    const now = deps.now();
    return {
      store: deps.store,
      timeZone: deps.timeZone,
      now,
      range: rangeIn(url, now),
      order: orderOf(url.searchParams),
      preview: deps.preview === true,
      pushContact: deps.pushContact === true,
      ingestOrigin: deps.ingestOrigin,
      ...forms,
    };
  };
  const render = (url: URL, forms?: Forms) =>
    renderScreen(route(url.pathname, url.searchParams), contextOf(url, forms));
  const tooLarge = () => answer("Too large", 413, { "content-type": "text/plain" });

  /** POST /add: the site is added and the snippet step follows (303), or the form comes back. */
  const add = async (req: Request, url: URL): Promise<Response> => {
    const form = await formOf(req);
    if (form === null) return tooLarge();
    const value = form.get("host") ?? "";
    const added = addSite(deps.store, value, deps.now());
    if (added.ok) {
      deps.log.info("site added");
      return answer(null, 303, { location: snippetHref(added.site.host) });
    }
    const page = render(new URL(ADD_HREF, url), {
      addForm: { value, error: added.error },
    });
    return servePage(req, page ?? "", 422);
  };

  /** POST /sites/<host>/remove: the site goes with its counts (R50) and Overview follows (303). */
  const remove = (host: string): Response => {
    if (!removeSite(deps.store, host)) return notFound();
    deps.log.info("site removed");
    return answer(null, 303, { location: homeHref() });
  };

  /**
   * POST /sites/<host>/marks: the day is marked (R420) and the site follows (303), or the form
   * comes back with the reason and what was typed (R421). POST /sites/<host>/marks/remove takes the
   * mark of a day away; a day without one, as on a second press, leads to the site as well.
   */
  const mark = async (
    req: Request,
    url: URL,
    host: string,
    action: "mark" | "unmark",
  ): Promise<Response> => {
    const form = await formOf(req);
    if (form === null) return tooLarge();
    const site = deps.store.sites().find((s) => s.host === host);
    if (site === undefined) return notFound();
    const now = deps.now();
    const day = form.get("day") ?? "";
    if (action === "unmark") {
      if (unmarkDay(deps.store, site, day)) deps.log.info("mark removed");
    } else {
      const text = form.get("text") ?? "";
      const marked = markDay(deps.store, site, { day, text }, { now, timeZone: deps.timeZone });
      if (!marked.ok) {
        const page = render(url, { markForm: { day, text, errors: marked.errors } });
        return servePage(req, page ?? "", 422);
      }
      deps.log.info("day marked");
    }
    return answer(null, 303, { location: siteHref(host, rangeIn(url, now)) });
  };

  /** POST /notifications/<action>, sent by the row's script as JSON. */
  const push = async (req: Request, action: NotificationAction): Promise<Response> => {
    const text = await textOf(req);
    if (text === null) return tooLarge();
    const fields = fieldsOf(text);
    if (fields === null) return json({ status: 400, body: { error: "request" } });
    const { store, log, now } = deps;
    const on = deps.pushContact === true && deps.preview !== true;
    return json(
      notify({ store, log, now, on }, action, fields, (from) => deviceOrigin(from, req, allowed)),
    );
  };

  return async (req) => {
    const host = hostCheck(req, allowed);
    if (host === "bad") return answer(null, 400);
    if (host === "unknown") return answer(null, 421);
    let url: URL;
    try {
      url = new URL(req.url);
    } catch {
      return answer(null, 400);
    }
    if (req.method !== "GET" && req.method !== "HEAD") {
      if (req.method !== "POST") return answer(null, 405, { allow: "GET, HEAD, POST" });
      if (!sameOrigin(req, allowed, proxies)) {
        return answer("Forbidden", 403, { "content-type": "text/plain; charset=utf-8" });
      }
      if (url.pathname === ADD_HREF) return add(req, url);
      const switched = notificationAction(url.pathname);
      if (switched !== null) return push(req, switched);
      const asked = siteAction(url.pathname);
      if (asked === null) return notFound();
      if (asked.action === "remove") return remove(asked.host);
      return mark(req, url, asked.host, asked.action);
    }
    if (url.pathname === "/health") {
      const health = await deps.health.handler(req);
      const headers = Object.fromEntries(health.headers.entries());
      return answer(health.body, health.status, headers);
    }
    if (url.pathname === NOTIFICATIONS) {
      return json(deviceState(deps.store, req.headers.get(DEVICE_HEADER) ?? ""));
    }
    const asset = assets.get(url.pathname);
    if (asset !== undefined) return serveAsset(req, asset, url.searchParams.get("v"));
    if (req.headers.has(WAITS_HEADER) && waitsAt(route(url.pathname, url.searchParams), deps.store))
      return answer(null, 204, { "cache-control": "no-store" });
    const page = render(url);
    if (page === null) return servePage(req, renderMissing(contextOf(url)), 404);
    return servePage(req, page, 200);
  };
}

export interface ListenOptions {
  /** The address to bind; loopback unless a setting says otherwise (R48). */
  readonly hostname: string;
  /** 0 picks a free port. */
  readonly port: number;
}

/** Starts the dashboard listener. A failure to bind throws; the caller logs it (V200). */
export function startDashboard(deps: DashboardDeps, listen: ListenOptions): Server<undefined> {
  const handle = createDashboard(deps);
  return Bun.serve({
    hostname: listen.hostname,
    port: listen.port,
    maxRequestBodySize: MAX_FORM_BYTES * 4,
    fetch: async (req) => {
      try {
        return await handle(req);
      } catch {
        deps.log.fail("V301", "the dashboard could not answer a request");
        return answer("Server error", 500, { "content-type": "text/plain; charset=utf-8" });
      }
    },
  });
}
