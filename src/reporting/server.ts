// The dashboard listener: server-rendered screens, the dashboard's own files and /health.
// Bound to loopback unless a setting says otherwise (R48); every page carries a content security
// policy with no inline script (R52); a request that changes state must come from the
// dashboard's own origin (R51).
import type { Server } from "bun";
import type { Logger } from "../errors/logger";
import type { Health } from "../health/health";
import type { Store } from "../store";
import { rangeOf, route } from "./routes";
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
}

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
 * A request that may change state comes from the dashboard's own page (R51): its Origin is this
 * origin on one of the allowed names, or a proxy name the settings list; without an Origin, the
 * browser marks it same-origin. Anything else is refused.
 */
export function sameOrigin(
  req: Request,
  allowed: ReadonlySet<string> = allowedHosts(),
  proxies: readonly string[] = [],
): boolean {
  const own = new URL(req.url).origin;
  const origin = req.headers.get("origin");
  if (origin === null) return req.headers.get("sec-fetch-site") === "same-origin";
  let name: string | null;
  try {
    name = hostName(new URL(origin).host);
  } catch {
    return false;
  }
  if (name === null || !allowed.has(name)) return false;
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

/** The listener's request handler, without the socket: tests call it directly. */
export function createDashboard(deps: DashboardDeps): (req: Request) => Promise<Response> {
  const assets = loadAssets();
  const proxies = deps.proxyHosts ?? [];
  const allowed = allowedHosts([...(deps.address === undefined ? [] : [deps.address]), ...proxies]);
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
      // No screen takes a POST yet: adding and removing a site arrive with their tickets.
      return notFound();
    }
    if (url.pathname === "/health") {
      const health = await deps.health.handler(req);
      const headers = Object.fromEntries(health.headers.entries());
      return answer(health.body, health.status, headers);
    }
    const asset = assets.get(url.pathname);
    if (asset !== undefined) return serveAsset(req, asset);
    const page = renderScreen(route(url.pathname), {
      store: deps.store,
      timeZone: deps.timeZone,
      now: deps.now(),
      range: rangeOf(url.searchParams),
      preview: deps.preview === true,
    });
    if (page === null) return notFound();
    return answer(req.method === "HEAD" ? null : page, 200, {
      "content-type": "text/html; charset=utf-8",
      "cache-control": "no-store",
    });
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
