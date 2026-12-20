// The dashboard listener: server-rendered screens, the dashboard's own files and /health.
// Bound to loopback unless a setting says otherwise (R48); every page carries a content security
// policy with no inline script (R52); a request that changes state must come from the
// dashboard's own origin (R51).
import type { Server } from "bun";
import type { Logger } from "../errors/logger";
import type { Health } from "../health/health";
import { addSite } from "../ingest/sites";
import type { Store } from "../store";
import type { AddForm } from "./add";
import { ADD_HREF, rangeOf, route, snippetHref } from "./routes";
import { renderScreen } from "./screens";
import { type Asset, loadAssets } from "./ui/assets";

export const CONTENT_SECURITY_POLICY = [
  "default-src 'none'",
  "script-src 'self'",
  "style-src 'self'",
  "img-src 'self'",
  "font-src 'self'",
  "connect-src 'self'",
  "manifest-src 'self'",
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
  /** The seeded preview: "Sample data" shows in the rail. */
  readonly preview?: boolean;
  /** The bound address, answered as a Host besides the loopback names. */
  readonly address?: string;
  /** Names a reverse proxy sends the dashboard under (VIGIA_DASHBOARD_HOSTS). */
  readonly proxyHosts?: readonly string[];
  /** Origin the snippet loads count.js from (VIGIA_INGEST_ORIGIN). */
  readonly ingestOrigin: string;
}

/** The largest form body read; a hostname field needs far less. */
export const MAX_FORM_BYTES = 4096;

/** Names the dashboard answers to whatever the settings say. */
export const LOOPBACK_HOSTS = ["localhost", "127.0.0.1", "[::1]"] as const;

/** A Host header or URL host without its port, lower-cased: "[::1]:8081" is "[::1]". */
export function hostName(host: string): string {
  const h = host.trim().toLowerCase();
  if (h.startsWith("[")) {
    const end = h.indexOf("]");
    return end < 0 ? h : h.slice(0, end + 1);
  }
  const colon = h.indexOf(":");
  return colon < 0 || colon !== h.lastIndexOf(":") ? h : h.slice(0, colon);
}

/** The names a request's Host may carry: loopback, the bound address and the proxy names. */
export function allowedHosts(extra: readonly string[] = []): ReadonlySet<string> {
  const names = extra.map((h) => (h.includes(":") && !h.startsWith("[") ? `[${h}]` : h));
  return new Set([...LOOPBACK_HOSTS, ...names.map(hostName)]);
}

/**
 * Against DNS rebinding: a page whose own name was pointed at this address sends that name as
 * its Host, so only the dashboard's own names are answered.
 */
export function knownHost(req: Request, allowed: ReadonlySet<string>): boolean {
  const host = req.headers.get("host") ?? new URL(req.url).host;
  return allowed.has(hostName(host));
}

/**
 * A request that may change state comes from the dashboard's own page (R51): its Origin is this
 * origin on one of the allowed names, or a proxy name the settings list. Without an Origin, or with
 * "null" (a form posted under the referrer policy no-referrer), the browser marks it same-origin.
 * Anything else is refused.
 */
export function sameOrigin(
  req: Request,
  allowed: ReadonlySet<string> = allowedHosts(),
  proxies: readonly string[] = [],
): boolean {
  const own = new URL(req.url).origin;
  const origin = req.headers.get("origin");
  if (origin === null || origin === "null") {
    return req.headers.get("sec-fetch-site") === "same-origin";
  }
  let name: string;
  try {
    name = hostName(new URL(origin).host);
  } catch {
    return false;
  }
  if (!allowed.has(name)) return false;
  return origin === own || proxies.map(hostName).includes(name);
}

type Body = ConstructorParameters<typeof Response>[0];

function answer(body: Body, status: number, headers: Record<string, string> = {}) {
  return new Response(body, { status, headers: { ...SECURITY_HEADERS, ...headers } });
}

function serveAsset(req: Request, asset: Asset): Response {
  const headers = { "content-type": asset.type, etag: asset.etag, "cache-control": "no-cache" };
  if (req.headers.get("if-none-match") === asset.etag) return answer(null, 304, headers);
  return answer(req.method === "HEAD" ? null : asset.body, 200, headers);
}

const notFound = () => answer("Not found", 404, { "content-type": "text/plain; charset=utf-8" });

const HTML_HEADERS = { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" };

/** The form fields of a POST, or null when the body is too large to be a form of this dashboard. */
async function formOf(req: Request): Promise<URLSearchParams | null> {
  const length = Number(req.headers.get("content-length") ?? "0");
  if (length > MAX_FORM_BYTES) return null;
  const text = await req.text();
  if (text.length > MAX_FORM_BYTES) return null;
  return new URLSearchParams(text);
}

/** The listener's request handler, without the socket: tests call it directly. */
export function createDashboard(deps: DashboardDeps): (req: Request) => Promise<Response> {
  const assets = loadAssets();
  const proxies = deps.proxyHosts ?? [];
  const allowed = allowedHosts([...(deps.address === undefined ? [] : [deps.address]), ...proxies]);
  const render = (url: URL, addForm?: AddForm) =>
    renderScreen(route(url.pathname), {
      store: deps.store,
      timeZone: deps.timeZone,
      now: deps.now(),
      range: rangeOf(url.searchParams),
      preview: deps.preview === true,
      ingestOrigin: deps.ingestOrigin,
      ...(addForm === undefined ? {} : { addForm }),
    });

  /** POST /add: the site is added and the snippet step follows (303), or the form comes back. */
  const add = async (req: Request, url: URL): Promise<Response> => {
    const form = await formOf(req);
    if (form === null) return answer("Too large", 413, { "content-type": "text/plain" });
    const value = form.get("host") ?? "";
    const added = addSite(deps.store, value, deps.now());
    if (added.ok) {
      deps.log.info("site added");
      return answer(null, 303, { location: snippetHref(added.site.host) });
    }
    const page = render(new URL(ADD_HREF, url), { value, error: added.error });
    return answer(page, 422, HTML_HEADERS);
  };

  return async (req) => {
    if (!knownHost(req, allowed)) return answer(null, 421);
    const url = new URL(req.url);
    if (req.method !== "GET" && req.method !== "HEAD") {
      if (req.method !== "POST") return answer(null, 405, { allow: "GET, HEAD, POST" });
      if (!sameOrigin(req, allowed, proxies)) {
        return answer("Forbidden", 403, { "content-type": "text/plain; charset=utf-8" });
      }
      if (url.pathname === ADD_HREF) return add(req, url);
      return notFound();
    }
    if (url.pathname === "/health") {
      const health = await deps.health.handler(req);
      const headers = Object.fromEntries(health.headers.entries());
      return answer(health.body, health.status, headers);
    }
    const asset = assets.get(url.pathname);
    if (asset !== undefined) return serveAsset(req, asset);
    const page = render(url);
    if (page === null) return notFound();
    return answer(req.method === "HEAD" ? null : page, 200, HTML_HEADERS);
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
