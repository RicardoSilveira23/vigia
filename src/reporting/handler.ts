import type { Clock } from "../collection/clock";
import { hourlyTotals } from "../collection/hourly";
import { RUN_INTERVAL_MS } from "../collection/scheduler";
import { floorHour } from "../collection/window";
import { type ErrorCode, errorLine } from "../errors/catalogue";
import { CSS, IMMUTABLE, SCRIPT, STATIC_FILES } from "./assets";
import type { ChartType } from "./chart";
import { chartCookie, chartTypeOf, isChartType } from "./chart-type";
import { type Chrome, renderChrome } from "./chrome";
import { formatCsv } from "./csv";
import { formatTime, timeAs } from "./dates";
import { html, type SafeHtml } from "./escape";
import { type FailedRun, failedRun, renderRunNotice } from "./failed-run";
import { ROOT_OPEN, renderPage, type Theme, type Updated } from "./layout";
import { type PageCache, stringBytes } from "./page-cache";
import { resolveRange } from "./range";
import type { ReportingStore } from "./read-store";
import { isAllowedHost, matchRoute, parseQuery, type Query, type QueryParameter } from "./rules";
import { SECURITY_HEADERS } from "./security-headers";
import { renderSiteCsv, renderSitePage } from "./site-page";
import { buildStatus, renderStatus } from "./status";
import { isTheme, safeBack, themeCookie, themeOf } from "./theme";
import { leadSites, renderOverview, sitePath } from "./traffic";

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
  /** R219: receives the one coded line of a 500; it names neither the request nor the exception. */
  readonly log: (line: string) => void;
  /** R286: where rendered pages are kept until the next run; none keeps nothing. */
  readonly pages?: PageCache<CachedPage>;
}

/** R48: the last successful hourly run must have ended less than this long ago. */
export const HEALTH_MAX_AGE_MS = 3 * 3_600_000;

/** R286: a page as kept: a 200 that sets nothing, before the reader's theme is put in. */
export type CachedPage = Page;

interface Page {
  readonly status: number;
  readonly body: string | Uint8Array;
  readonly type: "html" | "text" | "css" | "js" | "svg" | "csv" | "woff2" | "png";
  readonly disposition?: string;
  readonly allow?: string;
  readonly location?: string;
  readonly setCookie?: string;
  /** In place of `no-store`: only a font or an icon, whose address changes with its bytes. */
  readonly cache?: typeof IMMUTABLE;
}

const CONTENT_TYPES: Readonly<Record<Page["type"], string>> = {
  html: "text/html; charset=utf-8",
  text: "text/plain; charset=utf-8",
  css: "text/css; charset=utf-8",
  js: "text/javascript; charset=utf-8",
  svg: "image/svg+xml; charset=utf-8",
  csv: "text/csv; charset=utf-8",
  woff2: "font/woff2",
  png: "image/png",
};

function toResponse(page: Page, head: boolean): Response {
  const headers = new Headers(SECURITY_HEADERS);
  headers.set("Content-Type", CONTENT_TYPES[page.type]);
  const length =
    typeof page.body === "string" ? new TextEncoder().encode(page.body).length : page.body.length;
  headers.set("Content-Length", String(length));
  if (page.disposition !== undefined) headers.set("Content-Disposition", page.disposition);
  if (page.allow !== undefined) headers.set("Allow", page.allow);
  if (page.location !== undefined) headers.set("Location", page.location);
  if (page.setCookie !== undefined) headers.set("Set-Cookie", page.setCookie);
  if (page.cache !== undefined) headers.set("Cache-Control", page.cache);
  return new Response(head ? null : page.body, { status: page.status, headers });
}

function htmlPage(status: number, title: string, main: SafeHtml): Page {
  return { status, type: "html", body: renderPage(title, main).toString() };
}

/** R368: a page of figures, with the footer's times and, when the newest run failed, the notice in the band. */
function viewPage(
  title: string,
  view: {
    readonly main: SafeHtml;
    readonly script: boolean;
    readonly chrome: Chrome;
    readonly note?: string;
  },
  state: RunState,
): Page {
  return {
    status: 200,
    type: "html",
    body: renderPage(title, view.main, {
      script: view.script,
      chrome: view.chrome,
      updated: state.updated,
      band: state.failed === null ? null : renderRunNotice(state.failed),
      ...(view.note === undefined ? {} : { note: view.note }),
    }).toString(),
  };
}

/** A 302 to `location`, a path with a query; the body names nothing from the request. */
function redirect(location: string): Page {
  return { status: 302, type: "text", body: "Found", location };
}

/** The address with one parameter set (`value`) or removed (null); the other parameters keep their order. */
function withParameter(url: URL, name: string, value: string | null): string {
  const params = new URLSearchParams(url.searchParams);
  if (value === null) params.delete(name);
  else params.set(name, value);
  const query = params.toString();
  return `${url.pathname}${query === "" ? "" : `?${query}`}`;
}

/** R151: the Visitors tab is gone; its address leads to Traffic with every other parameter kept. */
function visitorsRedirect(url: URL): Page | null {
  // Exactly one `tab` and it is `visitors`; a repeated `tab` stays a 400 (R54).
  const tabs = url.searchParams.getAll("tab");
  return tabs.length === 1 && tabs[0] === "visitors"
    ? redirect(withParameter(url, "tab", "traffic"))
    : null;
}

/** R218: the code sits inside the sentence the page already shows, before its full stop. */
function generic(status: number, title: string, sentence: string, code: ErrorCode): Page {
  return htmlPage(
    status,
    title,
    html`<h1>${title}</h1>
<p>${sentence} (${code}).</p>`,
  );
}

/** R219: the line logged for a 500; it carries nothing of the request or of the exception. */
export function internalErrorLine(): string {
  return errorLine("V306", "dashboard: a request could not be answered");
}

/** A response for a failure outside the handler (the server's own error hook). */
export function genericResponse(status: 500): Response {
  return toResponse(generic(status, "Error", "Something went wrong", "V306"), false);
}

function badParameter(parameter: QueryParameter): Page {
  // Only the fixed name of the parameter is shown, never its value (R54).
  return generic(400, "Bad request", `The parameter ${parameter} is not valid`, "V301");
}

function queryOf(url: URL, now: Date, page: (query: Extract<Query, { ok: true }>) => Page): Page {
  const query = parseQuery(url.searchParams, now);
  return query.ok ? page(query) : badParameter(query.parameter);
}

function overview(deps: HandlerDeps, url: URL): Page {
  const moved = visitorsRedirect(url);
  if (moved !== null) return moved;
  return queryOf(url, deps.clock.now(), (query) => {
    const view = renderOverview(deps.store, deps.sites, query, deps.clock.now());
    return viewPage("All sites", view, runState(deps));
  });
}

interface RunState {
  readonly updated: Updated | null;
  readonly failed: FailedRun | null;
}

/**
 * The footer says when the data was last updated, the end of the last successful hourly run, and
 * when the next is due, one run interval later. R368: when the newest hourly run failed it says
 * when the figures are from and when the next run tries again, and the band carries the notice.
 */
function runState(deps: HandlerDeps): RunState {
  const stamp = (iso: string) => timeAs(iso, formatTime(iso));
  const failed = failedRun(deps.store);
  if (failed !== null) {
    const last = failed.figuresFrom;
    return {
      updated: { last: last === null ? null : stamp(last), next: stamp(failed.next), failed: true },
      failed,
    };
  }
  const last = deps.store.lastSuccessfulRun(hourlyTotals.name);
  if (last === null) return { updated: null, failed: null };
  const next = new Date(Date.parse(last) + RUN_INTERVAL_MS).toISOString();
  return { updated: { last: stamp(last), next: stamp(next) }, failed: null };
}

/** R363: Collection status has no range; its bottom bar leads by the default one. */
function statusPage(deps: HandlerDeps, url: URL): Page {
  const now = deps.clock.now();
  const query = parseQuery(new URLSearchParams(), now);
  if (!query.ok) throw new Error("the default query is always valid");
  const leads = leadSites(deps.store, deps.sites, resolveRange(query, now, null), now);
  const model = buildStatus(deps.store, deps.datasets, deps.clock, {
    sites: deps.sites,
    watched: deps.watchedScopes ?? [],
  });
  return {
    status: 200,
    type: "html",
    body: renderStatus(
      model,
      renderChrome({ kind: "status", query, leads, from: url.searchParams.get("from") }),
    ).toString(),
  };
}

function sitePage(deps: HandlerDeps, host: string, url: URL, type: ChartType): Page {
  // An unknown site is answered before the parameters are looked at (R54).
  if (!deps.sites.includes(host))
    return generic(404, "Not found", "There is nothing at this address", "V303");
  const moved = visitorsRedirect(url);
  if (moved !== null) return moved;
  // R152: the site switcher sends `site`; a configured site is followed, with the rest kept and no path.
  const chosen = url.searchParams.get("site");
  if (chosen !== null && deps.sites.includes(chosen)) {
    const params = new URLSearchParams(url.searchParams);
    params.delete("site");
    params.delete("page");
    const query = params.toString();
    return redirect(`${sitePath(chosen)}${query === "" ? "" : `?${query}`}`);
  }
  return queryOf(url, deps.clock.now(), (query) => {
    // R172, R175: `format=csv` asks for the file of the tab; the errors above are the page's own.
    const formats = url.searchParams.getAll("format");
    if (formats.length > 0) {
      if (formats.length !== 1 || formats[0] !== "csv")
        return generic(400, "Bad request", "The parameter format is not valid", "V301");
      const file = renderSiteCsv(
        deps.store,
        host,
        query,
        deps.clock.now(),
        deps.watchedPaths ?? [],
      );
      return {
        status: 200,
        type: "csv",
        body: formatCsv(file.blocks),
        disposition: `attachment; filename="${file.fileName}"`,
      };
    }
    const view = renderSitePage(
      deps.store,
      host,
      query,
      deps.clock.now(),
      deps.watchedPaths ?? [],
      deps.sites,
      type,
    );
    return viewPage(view.title, view, runState(deps));
  });
}

/**
 * R180, R181, R182: `GET /theme?to=dark&back=/path` sets the pick and returns to a path on this origin
 * (the overview for any other address). A `to` other than light or dark sets nothing.
 */
function themeRoute(url: URL): Page {
  const to = url.searchParams.get("to");
  const back = redirect(safeBack(url.searchParams.get("back")));
  return isTheme(to) ? { ...back, setCookie: themeCookie(to) } : back;
}

/**
 * R308, R311: `GET /chart?to=bars|line&back=/path` works as `/theme` does: it sets the pick and returns
 * to a path on this origin (the overview for any other address). A `to` other than the two sets nothing.
 */
function chartLink(url: URL): Page {
  const to = url.searchParams.get("to");
  const back = redirect(safeBack(url.searchParams.get("back")));
  return isChartType(to) ? { ...back, setCookie: chartCookie(to) } : back;
}

/** R179: the picked theme is a class on the root element, so the page arrives in it with no flash. */
function withTheme(page: Page, theme: Theme | null): Page {
  if (theme === null || page.type !== "html" || typeof page.body !== "string") return page;
  return { ...page, body: page.body.replace(ROOT_OPEN, `<html lang="en" class="${theme}">`) };
}

/**
 * R286: what a kept page rests on: the newest run log line and the current UTC hour. Every page
 * reads the clock to the hour at most (ranges, due hours and days, "today so far"), so a page
 * rendered in the same generation is the same page.
 */
function generationOf(deps: HandlerDeps): string {
  return `${deps.store.lastRunId() ?? "none"} ${floorHour(deps.clock.now()).toISOString()}`;
}

/**
 * R286: the overview and the site pages, kept by path and query until the generation changes. Only a
 * 200 that sets no cookie and moves nowhere is kept; an error or a redirect is rendered each time.
 */
function remembered(deps: HandlerDeps, url: URL, render: () => Page, variant = ""): Page {
  const cache = deps.pages;
  if (cache === undefined) return render();
  // R309: the chart type changes the page, so a page is kept once per type.
  const key = `${variant}${url.pathname}${url.search}`;
  const before = generationOf(deps);
  const kept = cache.get(before, key);
  if (kept !== null) return kept;
  const page = render();
  const keep = page.status === 200 && page.location === undefined && page.setCookie === undefined;
  // A page rendered across a new run or hour is served once but not kept.
  if (keep && generationOf(deps) === before) {
    const bytes = typeof page.body === "string" ? stringBytes(page.body) : page.body.length;
    cache.set(before, key, page, bytes);
  }
  return page;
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
    return generic(421, "Misdirected request", "This host is not served here", "V305");
  }
  // R51
  if (request.method !== "GET" && request.method !== "HEAD") {
    return {
      ...generic(405, "Method not allowed", "Only GET and HEAD are served", "V304"),
      allow: "GET, HEAD",
    };
  }
  let url: URL;
  try {
    url = new URL(request.url);
  } catch {
    return generic(400, "Bad request", "The request could not be read", "V300");
  }
  // R309: read once, here, and passed down as a value.
  const type = chartTypeOf(request.headers.get("cookie"));
  const found = matchRoute(url.pathname);
  switch (found.kind) {
    case "overview":
      return remembered(deps, url, () => overview(deps, url));
    case "site":
      return remembered(deps, url, () => sitePage(deps, found.host, url, type), type);
    case "status":
      return statusPage(deps, url);
    case "health":
      return health(deps);
    case "theme":
      return themeRoute(url);
    case "chart":
      return chartLink(url);
    case "asset":
      return found.name === "css"
        ? { status: 200, type: "css", body: CSS }
        : { status: 200, type: "js", body: SCRIPT };
    case "file": {
      const file = STATIC_FILES.get(found.path);
      if (file === undefined)
        return generic(404, "Not found", "There is nothing at this address", "V302");
      return { status: 200, type: file.kind, body: file.bytes, cache: IMMUTABLE };
    }
    case "notFound":
      return generic(404, "Not found", "There is nothing at this address", "V302");
  }
}

/** `(Request) => Response`: testable without a socket. Never throws, never leaks an error. */
export function createHandler(deps: HandlerDeps): (request: Request) => Response {
  return (request) => {
    const head = request.method === "HEAD";
    try {
      return toResponse(
        withTheme(route(deps, request), themeOf(request.headers.get("cookie"))),
        head,
      );
    } catch {
      // The answer is built first; a failing log must not turn it into a second failure.
      const response = toResponse(generic(500, "Error", "Something went wrong", "V306"), head);
      try {
        deps.log(internalErrorLine());
      } catch {}
      return response;
    }
  };
}
