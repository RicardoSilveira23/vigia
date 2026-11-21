import type { Clock } from "../collection/clock";
import { hourlyTotals } from "../collection/hourly";
import { CSS, MARK, SCRIPT } from "./assets";
import { html, type SafeHtml } from "./escape";
import { type PageLook, renderPage } from "./layout";
import {
  carryLook,
  DEFAULT_LOOK,
  LOOK_CSS,
  lookCssPath,
  renderLookSwitch,
  requestedLook,
} from "./looks";
import type { ReportingStore } from "./read-store";
import { isAllowedHost, matchRoute, parseQuery, type Query, type QueryParameter } from "./rules";
import { buildStatus, renderStatus } from "./status";
import { rangeQuery, renderOverview, renderSiteTraffic, sitePath } from "./traffic";

export interface HandlerDeps {
  readonly sites: readonly string[];
  readonly allowedHosts: readonly string[];
  /** The names of every dataset the collection module runs. */
  readonly datasets: readonly string[];
  /** `site path` for each configured watched path: what the watched dataset must hold rows for. */
  readonly watchedScopes?: readonly string[];
  /** The configured watched paths with their labels; the labels are not stored. */
  readonly watchedPaths?: readonly {
    readonly site: string;
    readonly path: string;
    readonly label: string;
  }[];
  readonly store: ReportingStore;
  readonly clock: Clock;
}

/** R48: the last successful hourly run must have ended less than this long ago. */
export const HEALTH_MAX_AGE_MS = 3 * 3_600_000;

interface Page {
  readonly status: number;
  readonly body: string;
  readonly type: "html" | "text" | "css" | "js" | "svg";
  readonly allow?: string;
}

// R53: set in one place, on every response, whatever made it.
const SECURITY_HEADERS: Readonly<Record<string, string>> = {
  "Content-Security-Policy":
    "default-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
  "Cache-Control": "no-store",
};

const CONTENT_TYPES: Readonly<Record<Page["type"], string>> = {
  html: "text/html; charset=utf-8",
  text: "text/plain; charset=utf-8",
  css: "text/css; charset=utf-8",
  js: "text/javascript; charset=utf-8",
  svg: "image/svg+xml; charset=utf-8",
};

function toResponse(page: Page, head: boolean): Response {
  const headers = new Headers(SECURITY_HEADERS);
  headers.set("Content-Type", CONTENT_TYPES[page.type]);
  headers.set("Content-Length", String(new TextEncoder().encode(page.body).length));
  if (page.allow !== undefined) headers.set("Allow", page.allow);
  return new Response(head ? null : page.body, { status: page.status, headers });
}

function htmlPage(
  status: number,
  title: string,
  main: SafeHtml,
  script = false,
  look?: PageLook,
): Page {
  return { status, type: "html", body: renderPage(title, main, { script, look }).toString() };
}

type OkQuery = Extract<Query, { ok: true }>;

/** A page shown in one of the candidate looks, with the switch; a look named in the URL stays on its links. */
function lookedPage(
  url: URL,
  path: string,
  query: OkQuery,
  title: string,
  view: { readonly main: SafeHtml; readonly script: boolean },
): Page {
  const asked = requestedLook(url.searchParams);
  const current = asked ?? DEFAULT_LOOK;
  const page = htmlPage(200, title, view.main, view.script, {
    css: lookCssPath(current),
    switcher: renderLookSwitch(path, rangeQuery(query), current),
  });
  return asked === null ? page : { ...page, body: carryLook(page.body, asked) };
}

function generic(status: number, title: string, message: string): Page {
  return htmlPage(status, title, html`<h1>${title}</h1>\n<p>${message}</p>`);
}

/** A response for a failure outside the handler (the server's own error hook). */
export function genericResponse(status: 500): Response {
  return toResponse(generic(status, "Error", "Something went wrong."), false);
}

function badParameter(parameter: QueryParameter): Page {
  // Only the fixed name of the parameter is shown, never its value (R54).
  return generic(400, "Bad request", `The parameter ${parameter} is not valid.`);
}

function queryOf(url: URL, page: (query: Extract<Query, { ok: true }>) => Page): Page {
  const query = parseQuery(url.searchParams);
  return query.ok ? page(query) : badParameter(query.parameter);
}

function rangeText(query: Extract<Query, { ok: true }>): string {
  return query.range === "custom" ? `custom, ${query.from} to ${query.to}` : query.range;
}

function overview(deps: HandlerDeps, url: URL): Page {
  return queryOf(url, (query) => {
    const view = renderOverview(deps.store, deps.sites, query, deps.clock.now(), rangeText(query));
    return lookedPage(url, "/", query, "Overview", view);
  });
}

function sitePage(deps: HandlerDeps, host: string, url: URL): Page {
  // An unknown site is answered before the parameters are looked at (R54).
  if (!deps.sites.includes(host))
    return generic(404, "Not found", "There is nothing at this address.");
  return queryOf(url, (query) => {
    const view = renderSiteTraffic(
      deps.store,
      host,
      query,
      deps.clock.now(),
      rangeText(query),
      deps.watchedPaths ?? [],
    );
    return lookedPage(url, sitePath(host), query, host, view);
  });
}

function health(deps: HandlerDeps): Page {
  const last = deps.store.lastSuccessfulRun(hourlyTotals.name);
  const age = last === null ? Number.NaN : deps.clock.now().getTime() - Date.parse(last);
  // No site data in the body: the word only (R48).
  const fresh = age < HEALTH_MAX_AGE_MS;
  return { status: fresh ? 200 : 503, type: "text", body: fresh ? "ok" : "stale" };
}

function route(deps: HandlerDeps, request: Request): Page {
  // R50 first, so that nothing else tells a stranger anything.
  if (!isAllowedHost(request.headers.get("host"), deps.allowedHosts)) {
    return generic(421, "Misdirected request", "This host is not served here.");
  }
  // R51
  if (request.method !== "GET" && request.method !== "HEAD") {
    return {
      ...generic(405, "Method not allowed", "Only GET and HEAD are served."),
      allow: "GET, HEAD",
    };
  }
  let url: URL;
  try {
    url = new URL(request.url);
  } catch {
    return generic(400, "Bad request", "The request could not be read.");
  }
  const found = matchRoute(url.pathname);
  switch (found.kind) {
    case "overview":
      return overview(deps, url);
    case "site":
      return sitePage(deps, found.host, url);
    case "status":
      return {
        status: 200,
        type: "html",
        body: renderStatus(
          buildStatus(deps.store, deps.datasets, deps.clock, {
            sites: deps.sites,
            watched: deps.watchedScopes ?? [],
          }),
        ).toString(),
      };
    case "health":
      return health(deps);
    case "asset":
      if (found.name === "mark") return { status: 200, type: "svg", body: MARK };
      return found.name === "css"
        ? { status: 200, type: "css", body: CSS }
        : { status: 200, type: "js", body: SCRIPT };
    case "look":
      return { status: 200, type: "css", body: LOOK_CSS[found.id] };
    case "notFound":
      return generic(404, "Not found", "There is nothing at this address.");
  }
}

/** `(Request) => Response`: testable without a socket. Never throws, never leaks an error. */
export function createHandler(deps: HandlerDeps): (request: Request) => Response {
  return (request) => {
    let page: Page;
    try {
      page = route(deps, request);
    } catch {
      page = generic(500, "Error", "Something went wrong.");
    }
    return toResponse(page, request.method === "HEAD");
  };
}
