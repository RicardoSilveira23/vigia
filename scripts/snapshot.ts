// `bun run snapshot <dir>`: the seeded preview written as static files for the public demo. It
// crawls every view from Overview (each site, every page and source, the lists of all of them,
// Settings, the screens with a form and one snippet step) in each range and one step back, and writes
// each as `index.html` under a folder of its own, with the dashboard's assets beside them. A range
// lives in the path, not the query: `/7d/sites/<host>/` is the site over 7 days, `/12m/back-1/`
// Overview over the 12 months before. A source's name goes in the path as a safe file name of its
// own, and its way back is always the site: one file per source. A list of one site has the site as
// its last folder, `/sources/<host>/`, and Overview in another order that order, `/7d/order-name/`.
// What an address that names nothing shows is `404.html`, where static servers look for it.
// Links to anything not written lose their address, so every link of the demo resolves to a file.
// The forms post nowhere and their buttons are off: a static demo cannot add or remove a site, or
// add a note. Exits 1 when any view fails, 2 without a folder or with a bad DEMO_BEACON_ORIGIN. When
// that setting names an https origin, every page loads its counter and the content policy allows
// that origin (#367).

import { createHash } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { PREVIEW_NOW, startPreview } from "../src/preview";
import { todayIn } from "../src/reporting/dates";
import type { RangeChoice } from "../src/reporting/queries";
import {
  DEFAULT_RANGE,
  orderOf,
  rangeOf,
  route,
  siteAction,
  snippetHref,
  sourceHref,
} from "../src/reporting/routes";
import { SECURITY_HEADERS } from "../src/reporting/server";
import { loadAssets } from "../src/reporting/ui/assets";

/** The preview's today (its clock is fixed, in UTC): a range is read as the preview reads it. */
const TODAY = todayIn(PREVIEW_NOW, "UTC");
/** The range of a dashboard address, as the preview reads it. */
const rangeIn = (url: URL) => rangeOf(url.searchParams, TODAY);

/** How many steps back a range is written; links further back lose their address. */
export const BACK_STEPS = 1;
/** A guard against a crawl that never ends: far more than the seeded preview has. */
const MAX_VIEWS = 2_000;

/** An address that names nothing, and the file with what is shown there. */
const NOWHERE = "/nowhere";
export const NOT_FOUND_FILE = "404.html";

/** The demo's note on its forms, shown where the form would act. */
export const DEMO_NOTE = "This is a demo: nothing is added or removed here.";

/** The path prefix of a range; empty for the default. */
export function rangePrefix(range: Required<RangeChoice>): string {
  if (range.length === DEFAULT_RANGE.length && range.back === 0) return "";
  return `/${range.length}${range.back > 0 ? `/back-${range.back}` : ""}`;
}

/**
 * The static address of a dashboard address, or null when the snapshot does not write it: an
 * asset keeps its path, a screen gets its range prefix and a closing slash.
 */
export function staticHref(
  value: string,
  base: URL,
  assets: ReadonlySet<string>,
  written: (key: string) => boolean,
): string | null {
  if (value.startsWith("#")) return value;
  let url: URL;
  try {
    url = new URL(value, base);
  } catch {
    return null;
  }
  if (url.origin !== base.origin) return value;
  if (assets.has(url.pathname)) return `${url.pathname}${url.search}`;
  const key = viewKey(url);
  if (key === null || !written(key)) return null;
  return staticPath(url);
}

/** What a dashboard address names, its query read for a source. */
const routeOf = (url: URL) => route(url.pathname, url.searchParams);

/**
 * What a query says beside the range, as a folder: the site a list is of, the order of Overview.
 * Empty for the list of all sites, the order it has by itself and every other screen.
 */
function chosen(url: URL, named: ReturnType<typeof route>): string {
  if (named.screen === "home") {
    const order = orderOf(url.searchParams);
    return order === "most" ? "" : `order-${order}/`;
  }
  const lists = named.screen === "sources" || named.screen === "pages";
  return lists && named.host !== null ? `${encodeURIComponent(named.host)}/` : "";
}

/**
 * The key of a screen's address: its path, range and, for a source, its name, for a list the site
 * it is of, for Overview its order; the same however the query is spelled and whichever page led to
 * a source.
 */
export function viewKey(url: URL): string | null {
  const named = routeOf(url);
  if (named.screen === "none") return null;
  const range = rangeIn(url);
  const name =
    named.screen === "source" ? `${encodeURIComponent(named.name)}|` : chosen(url, named);
  return `${url.pathname}|${name}${range.length}|${range.back}`;
}

/**
 * A source's name as a folder name: what is legible of it, then a part of its hash, so that two
 * names never meet, also where the file system ignores case, and none is special to it.
 */
export function sourceFolder(name: string): string {
  const legible = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 40);
  const hash = createHash("sha256").update(name).digest("hex").slice(0, 12);
  return legible === "" ? hash : `${legible}-${hash}`;
}

/** The address a view is fetched at: a source without the page that led to it. */
function viewUrl(url: URL): URL {
  const named = routeOf(url);
  if (named.screen !== "source") return url;
  return new URL(sourceHref(named.host, named.kind, named.name, rangeIn(url)), url);
}

/** A screen's static path: the range prefix, then the path with a closing slash. */
export function staticPath(url: URL): string {
  const path = url.pathname.endsWith("/") ? url.pathname : `${url.pathname}/`;
  const named = routeOf(url);
  const last = named.screen === "source" ? `${sourceFolder(named.name)}/` : chosen(url, named);
  return `${rangePrefix(rangeIn(url))}${path}${last}`;
}

/** Where a static path's file goes under the folder: each segment decoded, then `index.html`. */
export function fileOf(dir: string, path: string): string {
  const segments = path.split("/").filter((s) => s !== "");
  for (const s of segments) {
    const name = decodeURIComponent(s);
    if (name === "." || name === ".." || /[\\/:*?"<>|]/.test(name)) {
      throw new Error("a path segment cannot be written as a file name");
    }
  }
  return join(dir, ...segments.map((s) => decodeURIComponent(s)), "index.html");
}

/** `data-opens` is the page whose links a sheet opens for. */
const LINK = /\b(href|src|action|data-opens)="([^"]*)"/g;
const fromAttr = (value: string) => value.replaceAll("&amp;", "&");
const toAttr = (value: string) => value.replaceAll("&", "&amp;");

/** The addresses a page names, unescaped. */
export function linksOf(html: string): string[] {
  return [...html.matchAll(LINK)].map((m) => fromAttr(m[2] ?? ""));
}

/**
 * The page as the demo serves it: every address made static, an address not written dropped (the
 * link stays as text, marked disabled), and each form made inert with the demo's note.
 */
export function rewritePage(
  html: string,
  base: URL,
  assets: ReadonlySet<string>,
  written: (key: string) => boolean,
): string {
  const linked = html.replace(LINK, (whole, attr: string, value: string) => {
    if (attr === "action") return whole;
    const target = staticHref(fromAttr(value), base, assets, written);
    if (target !== null) return `${attr}="${toAttr(target)}"`;
    return attr === "href" ? `aria-disabled="true"` : whole;
  });
  return inertForms(linked);
}

/** Forms post nowhere and their submit buttons are off; one that asks for something ends in the note. */
export function inertForms(html: string): string {
  return html.replace(
    /<form\b([^>]*)>([\s\S]*?)<\/form>/g,
    (_whole, attrs: string, body: string) => {
      const kept = attrs
        .replace(/\s+method="[^"]*"/, "")
        .replace(/\s+action="[^"]*"/, ' action="#"');
      const off = body.replace(/<button\b([^>]*\btype="submit"[^>]*)>/g, "<button$1 disabled>");
      const note = /\bclass="ask"/.test(attrs) ? `<p class="told" data-demo>${DEMO_NOTE}</p>` : "";
      return `<form${kept} data-demo>${off}${note}</form>`;
    },
  );
}

/** A bare host name: labels of letters, digits and inner hyphens, at least two of them. */
const HOST_NAME = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/;

/** The setting naming the counter that counts the demo's own visits. */
export const BEACON_SETTING = "DEMO_BEACON_ORIGIN";

/**
 * The origin of the counter that counts the demo's own visits: an https origin with nothing after
 * it, or null when the setting is unset or empty. Anything else throws, naming the setting.
 */
export function beaconOrigin(value: string | undefined): string | null {
  if (value === undefined || value === "") return null;
  let url: URL | null = null;
  try {
    url = new URL(value);
  } catch {}
  if (
    url === null ||
    url.protocol !== "https:" ||
    !HOST_NAME.test(url.hostname) ||
    (value !== url.origin && value !== `${url.origin}/`)
  ) {
    throw new Error(`${BEACON_SETTING} is not an https origin`);
  }
  return url.origin;
}

/**
 * The page with the counter's script, deferred, at the end of its head. The counter counts page
 * loads, so the page's links load pages (`data-plain-links`, read by app.js) and each is counted.
 */
export function withBeacon(html: string, origin: string): string {
  if (html.split("</head>").length !== 2) throw new Error("a page without exactly one </head>");
  return html
    .replace(/<html\b/, "<html data-plain-links")
    .replace("</head>", () => `<script defer src="${origin}/count.js"></script></head>`);
}

/** The directives the counter needs: its script, its hit, and the pixel it falls back to. */
const BEACON_DIRECTIVES = ["script-src", "connect-src", "img-src"];

/**
 * The demo's headers file: the dashboard's security headers on every answer. With a counter, its
 * origin is allowed beside 'self' for the directives it needs, and for nothing else.
 */
export function headersFile(beacon: string | null = null): string {
  const policy = (value: string) =>
    value
      .split("; ")
      .map((d) =>
        beacon !== null && BEACON_DIRECTIVES.includes(d.split(" ")[0] ?? "") ? `${d} ${beacon}` : d,
      )
      .join("; ");
  const lines = Object.entries(SECURITY_HEADERS).map(
    ([name, value]) => `  ${name}: ${name === "content-security-policy" ? policy(value) : value}`,
  );
  return `/*\n${lines.join("\n")}\n`;
}

export interface SnapshotResult {
  readonly views: number;
  readonly failures: readonly string[];
}

/** Crawls the seeded preview and writes the demo into `dir`; each page loads `beacon`'s counter when given. */
export async function snapshot(dir: string, beacon: string | null = null): Promise<SnapshotResult> {
  const preview = await startPreview({ port: 0, quiet: true });
  const failures: string[] = [];
  const pages = new Map<string, { url: URL; html: string }>();
  try {
    const origin = new URL(preview.url);
    const assets = loadAssets();
    const assetPaths = new Set(assets.keys());
    // The list of sites opens as a sheet, so that no link leads to its page.
    const queue = ["/", "/add", "/sites"].map((path) => new URL(path, origin));
    const seen = new Set<string>();
    let snippetQueued = false;
    const enqueue = (url: URL) => {
      const key = viewKey(url);
      if (key === null || seen.has(key)) return;
      if (rangeIn(url).back > BACK_STEPS) return;
      seen.add(key);
      queue.push(viewUrl(url));
    };
    for (const url of queue) seen.add(viewKey(url) ?? url.pathname);

    while (queue.length > 0) {
      const url = queue.shift() as URL;
      if (pages.size >= MAX_VIEWS) {
        failures.push(`more than ${MAX_VIEWS} views`);
        break;
      }
      const response = await fetch(url, { redirect: "manual" });
      const html = await response.text();
      if (response.status !== 200) {
        failures.push(`${url.pathname}${url.search}: ${response.status}`);
        continue;
      }
      pages.set(viewKey(url) as string, { url, html });
      for (const link of linksOf(html)) {
        let target: URL;
        try {
          target = new URL(link, url);
        } catch {
          failures.push(`${url.pathname}: an address that does not parse`);
          continue;
        }
        if (target.origin !== origin.origin || assetPaths.has(target.pathname)) continue;
        const screen = routeOf(target);
        if (screen.screen === "site" && !snippetQueued) {
          snippetQueued = true;
          enqueue(new URL(snippetHref(screen.host), origin));
        }
        enqueue(target);
      }
    }

    const written = (key: string) => pages.has(key);
    const write = (file: string, url: URL, html: string) => {
      mkdirSync(dirname(file), { recursive: true });
      const page = rewritePage(html, url, assetPaths, written);
      writeFileSync(file, beacon === null ? page : withBeacon(page, beacon));
    };
    const nowhere = new URL(NOWHERE, origin);
    const missing = await fetch(nowhere);
    if (missing.status !== 404) failures.push(`${NOWHERE}: ${missing.status}`);
    write(join(dir, NOT_FOUND_FILE), nowhere, await missing.text());
    for (const { url, html } of pages.values()) {
      write(fileOf(dir, staticPath(url)), url, html);
      for (const link of linksOf(html)) {
        const target = new URL(link, url);
        if (target.origin === origin.origin && routeOf(target).screen === "none") {
          if (!assetPaths.has(target.pathname) && siteAction(target.pathname) === null) {
            failures.push(`${url.pathname}: links to ${target.pathname}, which is not written`);
          }
        }
      }
    }
    for (const [path, asset] of assets) {
      const file = join(dir, ...path.split("/").filter((s) => s !== ""));
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, asset.body);
    }
    writeFileSync(join(dir, "_headers"), headersFile(beacon));

    const kinds = new Set([...pages.values()].map((p) => routeOf(p.url).screen));
    for (const kind of [
      ...(["home", "sources", "pages", "sites", "settings", "site", "page", "source"] as const),
      ...(["site-settings", "marks", "remove", "add", "snippet"] as const),
    ]) {
      if (!kinds.has(kind)) failures.push(`no ${kind} view was written`);
    }
  } catch (error) {
    failures.push(error instanceof Error ? error.message : String(error));
  } finally {
    await preview.stop();
  }
  return { views: pages.size, failures };
}

if (import.meta.main) {
  const dir = process.argv[2];
  if (dir === undefined || dir === "" || process.argv.length > 3) {
    console.error("usage: bun run snapshot <dir>");
    process.exit(2);
  }
  let beacon: string | null;
  try {
    beacon = beaconOrigin(process.env[BEACON_SETTING]);
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(2);
  }
  const result = await snapshot(dir, beacon);
  for (const failure of result.failures) console.error(`FAIL ${failure}`);
  if (result.failures.length > 0) process.exit(1);
  console.log(`snapshot: ${result.views} views written`);
}
