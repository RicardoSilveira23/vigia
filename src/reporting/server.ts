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
}

/**
 * A request that may change state comes from the dashboard's own page: its Origin names this
 * origin, or, without an Origin, the browser marks it same-origin. Anything else is refused (R51).
 */
export function sameOrigin(req: Request): boolean {
  const own = new URL(req.url).origin;
  const origin = req.headers.get("origin");
  if (origin !== null) return origin === own;
  return req.headers.get("sec-fetch-site") === "same-origin";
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
  return async (req) => {
    const url = new URL(req.url);
    if (req.method !== "GET" && req.method !== "HEAD") {
      if (req.method !== "POST") return answer(null, 405, { allow: "GET, HEAD, POST" });
      if (!sameOrigin(req)) {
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
