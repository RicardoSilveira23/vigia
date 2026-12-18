// The demo's edge function (R191 to R196): turns a request into the stored file of a snapshot.
// A Cloudflare Worker module over a static-assets binding that serves the snapshot directory at its
// root. It imports only pure modules, so it bundles for the Workers runtime; it makes no request
// but the ones to its own binding.

import { chartCookie, chartTypeOf, isChartType } from "../reporting/chart-type";
import { SECURITY_HEADERS } from "../reporting/security-headers";
import { isTheme, safeBack, themeCookie, themeOf } from "../reporting/theme";
import { NOT_FOUND_KEY, requestKey } from "./key";
import { MANIFEST_FILE, type Manifest, type ManifestEntry } from "./manifest";

/** The part of the static-assets binding the function uses. */
export interface Env {
  readonly ASSETS: { fetch(request: Request): Promise<Response> };
}

const ALLOW = { Allow: "GET, HEAD" };

/** The host of Cloudflare Web Analytics' beacon, which Cloudflare adds to each page of the demo as it serves it. */
export const BEACON_ORIGIN = "https://static.cloudflareinsights.com";

/**
 * R53 on the demo: the server's policy, with the beacon's script allowed so it loads without a
 * console error. It reports to the demo's own /cdn-cgi/rum, which default-src 'self' already allows.
 * Only the demo carries it; the server never loads anything from another host.
 */
export const DEMO_CSP = `${SECURITY_HEADERS["Content-Security-Policy"]}; script-src 'self' ${BEACON_ORIGIN}`;

/** The server's security headers with the demo's policy. */
export const DEMO_HEADERS: Readonly<Record<string, string>> = {
  ...SECURITY_HEADERS,
  "Content-Security-Policy": DEMO_CSP,
};

/** Not on the stored pages' header list (R187): the answer of `/theme`, as the server writes it. */
const THEME_BODY = "Found";
const PLAIN_TEXT = "text/plain; charset=utf-8";

/** R229: the demo asks crawlers to stay off `/theme` and every address with a query. */
const ROBOTS_BODY = "User-agent: *\nDisallow: /theme\nDisallow: /*?\n";

const manifests = new WeakMap<Env, Promise<Manifest>>();

/** An asset's bytes through the binding: a fresh GET with no headers, and only a 200 counts. */
async function readAsset(env: Env, origin: string, file: string): Promise<ArrayBuffer> {
  const response = await env.ASSETS.fetch(
    new Request(new URL(`/${file}`, origin).href, { method: "GET" }),
  );
  if (response.status !== 200) throw new Error("asset not served");
  return response.arrayBuffer();
}

/** The manifest, read once per isolate; a failed read is forgotten so the next request tries again. */
function loadManifest(env: Env, origin: string): Promise<Manifest> {
  let loading = manifests.get(env);
  if (loading === undefined) {
    loading = readAsset(env, origin, MANIFEST_FILE).then((bytes) => {
      const manifest = JSON.parse(new TextDecoder().decode(bytes)) as Manifest;
      if (manifest.version !== 1) throw new Error("unknown manifest version");
      return manifest;
    });
    manifests.set(env, loading);
    loading.catch(() => {
      if (manifests.get(env) === loading) manifests.delete(env);
    });
  }
  return loading;
}

/** R53: every answer carries the server's security headers (the demo's policy), `Cache-Control: no-store` among them; a font or an icon replays its recorded cache header (R376). */
const empty = (status: number, extra: Record<string, string> = {}): Response =>
  new Response(null, { status, headers: { ...DEMO_HEADERS, ...extra } });

/** R193: `/theme?to=dark&back=/path` as the server answers it: the cookie, then a 302 to a path on this origin. */
function themeAnswer(url: URL, head: boolean): Response {
  const to = url.searchParams.get("to");
  const headers = new Headers(DEMO_HEADERS);
  headers.set("Content-Type", PLAIN_TEXT);
  headers.set("Content-Length", String(THEME_BODY.length));
  headers.set("Location", safeBack(url.searchParams.get("back")));
  if (isTheme(to)) headers.set("Set-Cookie", themeCookie(to));
  return new Response(head ? null : THEME_BODY, { status: 302, headers });
}

/** R312: `/chart?to=line&back=/path` as the server answers it: the cookie, then a 302 to a path on this origin. */
function chartAnswer(url: URL, head: boolean): Response {
  const to = url.searchParams.get("to");
  const headers = new Headers(DEMO_HEADERS);
  headers.set("Content-Type", PLAIN_TEXT);
  headers.set("Content-Length", String(THEME_BODY.length));
  headers.set("Location", safeBack(url.searchParams.get("back")));
  if (isChartType(to)) headers.set("Set-Cookie", chartCookie(to));
  return new Response(head ? null : THEME_BODY, { status: 302, headers });
}

/** R229: `/robots.txt` is answered here, not replayed from the snapshot. */
function robotsAnswer(head: boolean): Response {
  const headers = new Headers(DEMO_HEADERS);
  headers.set("Content-Type", PLAIN_TEXT);
  headers.set("Content-Length", String(ROBOTS_BODY.length));
  return new Response(head ? null : ROBOTS_BODY, { status: 200, headers });
}

/** R192, R312: the reader's variant (theme and chart type), or the one without a pick. */
function fileOf(entry: ManifestEntry, cookie: string | null): string {
  const theme = themeOf(cookie);
  const files = entry.files;
  if (chartTypeOf(cookie) === "line") {
    const line =
      theme === "light" ? files.lightLine : theme === "dark" ? files.darkLine : files.line;
    if (line !== undefined) return line;
  }
  return (theme === null ? undefined : files[theme]) ?? files.none;
}

async function replay(env: Env, request: Request, url: URL, head: boolean): Promise<Response> {
  const manifest = await loadManifest(env, url.origin);
  const key = requestKey(url);
  const found = Object.hasOwn(manifest.entries, key) ? manifest.entries[key] : undefined;
  // R194: a miss is the stored "Not found" page, whatever its status was recorded as.
  const entry = found ?? manifest.entries[NOT_FOUND_KEY];
  if (entry === undefined) return empty(404);
  const status = found === undefined ? 404 : entry.status;
  const body = await readAsset(env, url.origin, fileOf(entry, request.headers.get("cookie")));
  // R191: the headers are the recorded ones over the server's constant ones (R53), so a themed page
  // is never cached, with the demo's policy in place of the recorded one; nothing of the asset's own
  // answer is passed on.
  const headers = new Headers(DEMO_HEADERS);
  for (const [name, value] of Object.entries(entry.headers)) headers.set(name, value);
  headers.set("Content-Security-Policy", DEMO_CSP);
  // As the server does, a HEAD answer names the length of the body it leaves out.
  headers.set("Content-Length", String(body.byteLength));
  return new Response(head ? null : body, { status, headers });
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    // R195
    if (request.method !== "GET" && request.method !== "HEAD") return empty(405, ALLOW);
    const head = request.method === "HEAD";
    try {
      const url = new URL(request.url);
      if (url.pathname === "/robots.txt") return robotsAnswer(head);
      if (url.pathname === "/theme") return themeAnswer(url, head);
      if (url.pathname === "/chart") return chartAnswer(url, head);
      return await replay(env, request, url, head);
    } catch {
      // Nothing of the cause leaves the function.
      return empty(500);
    }
  },
};
