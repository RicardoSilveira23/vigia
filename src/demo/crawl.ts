// The crawl of the snapshot (R183 to R189): from `/`, over same-origin links, with no I/O of its
// own. The origin is a function from a request to a response, so tests run on a small fake one.

import { CHART_COOKIE } from "../reporting/chart-type";
import { SECURITY_HEADERS } from "../reporting/security-headers";
import { THEME_COOKIE } from "../reporting/theme";
import { NOT_FOUND_KEY, requestKey, STATUS_PATH } from "./key";
import { CARD_PATH, withLinkPreview } from "./link-preview";
import { BODY_DIR, type Manifest, type ManifestEntry, type RecordedHeaders } from "./manifest";

export interface Limits {
  /** Files in the snapshot, the manifest included (R189). */
  readonly maxFiles: number;
  /** Bytes in any one file (R189). */
  readonly maxFileBytes: number;
}

export const LIMITS: Limits = { maxFiles: 18_000, maxFileBytes: 20 * 1024 * 1024 };

/** A run that must end with exit 1; the message names a path or a limit, never a setting's value. */
export class SnapshotError extends Error {}

/** The demo's public origin and the picture a shared address of it shows (R228, R229). */
export interface LinkPreview {
  readonly origin: string;
  readonly card: Uint8Array;
}

export interface Crawled {
  readonly manifest: Manifest;
  /** Body files by path relative to the snapshot directory. */
  readonly files: ReadonlyMap<string, Uint8Array>;
}

const BASE = "http://snapshot.invalid";
const HEADERS = [
  "Content-Type",
  "Content-Security-Policy",
  "Referrer-Policy",
  "X-Content-Type-Options",
  "Location",
  "Content-Disposition",
] as const;
const NOT_FOUND_PROBE = "/snapshot-not-found-probe";

function decode(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#[0-9]+|amp|lt|gt|quot|apos);/gi, (whole, name: string) => {
    const lower = name.toLowerCase();
    if (lower === "amp") return "&";
    if (lower === "lt") return "<";
    if (lower === "gt") return ">";
    if (lower === "quot") return '"';
    if (lower === "apos") return "'";
    const code = lower.startsWith("#x")
      ? Number.parseInt(lower.slice(2), 16)
      : Number(lower.slice(1));
    return Number.isInteger(code) && code > 0 && code <= 0x10ffff
      ? String.fromCodePoint(code)
      : whole;
  });
}

function attributes(tag: string): Map<string, string> {
  const found = new Map<string, string>();
  for (const m of tag.matchAll(/([a-zA-Z_:][-\w:.]*)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/g)) {
    const name = (m[1] ?? "").toLowerCase();
    if (!found.has(name)) found.set(name, decode(m[2] ?? m[3] ?? m[4] ?? ""));
  }
  return found;
}

/** The URL of a same-origin address to follow, or null: other origins, `end`, `/theme`, `/chart`, no address. */
function followable(address: string, from: URL): URL | null {
  let url: URL;
  try {
    url = new URL(address, from);
  } catch {
    return null;
  }
  if (url.origin !== BASE) return null;
  url.hash = "";
  if (url.pathname === "/theme" || url.pathname === "/chart" || url.searchParams.has("end"))
    return null;
  // R368: the foot of each page links to Collection status with where it came from; the demo keeps one.
  if (url.pathname === STATUS_PATH) url.search = "";
  return url;
}

/** The chart type control of a page: its views are stored for each type (R312). */
const CHART_CONTROL = /aria-label="Chart type"/;

const STEP = /<a class="step (?:earlier|later)[^"]*"[^>]*>[\s\S]*?<\/a>\n?/g;

/** R233: the page without its earlier and later period links, whose `end` views are not stored. */
export function withoutSteps(page: string): string {
  return page.replace(STEP, "");
}

/** Every `href` and `src` of a page that is worth following. */
export function linksOf(page: string, from: URL): URL[] {
  const out: URL[] = [];
  for (const tag of page.matchAll(/<[a-zA-Z][^>]*>/g)) {
    const attrs = attributes(tag[0]);
    for (const name of ["href", "src"]) {
      const value = attrs.get(name);
      const url = value === undefined ? null : followable(value, from);
      if (url !== null) out.push(url);
    }
  }
  return out;
}

/** The address of every option of every GET form that has a select, with the form's hidden fields. */
export function formTargets(page: string, from: URL): URL[] {
  const out: URL[] = [];
  for (const form of page.matchAll(/<form\b([^>]*)>([\s\S]*?)<\/form>/gi)) {
    const attrs = attributes(form[1] ?? "");
    if ((attrs.get("method") ?? "get").toLowerCase() !== "get") continue;
    const inner = form[2] ?? "";
    const hidden: [string, string][] = [];
    for (const tag of inner.matchAll(/<input\b[^>]*>/gi)) {
      const a = attributes(tag[0]);
      const name = a.get("name");
      if (a.get("type")?.toLowerCase() === "hidden" && name !== undefined) {
        hidden.push([name, a.get("value") ?? ""]);
      }
    }
    const select = /<select\b([^>]*)>([\s\S]*?)<\/select>/i.exec(inner);
    const selectName = select === null ? undefined : attributes(select[1] ?? "").get("name");
    if (select === null || selectName === undefined) continue;
    for (const option of (select[2] ?? "").matchAll(/<option\b([^>]*)>/gi)) {
      const value = attributes(option[1] ?? "").get("value");
      if (value === undefined) continue;
      let url: URL;
      try {
        url = new URL(attrs.get("action") ?? from.pathname, from);
      } catch {
        continue;
      }
      if (url.origin !== BASE) continue;
      url.search = new URLSearchParams([...hidden, [selectName, value]]).toString();
      url.hash = "";
      out.push(url);
    }
  }
  return out;
}

export function extension(contentType: string): string {
  const type = contentType.split(";")[0]?.trim().toLowerCase();
  switch (type) {
    case "text/html":
      return "html";
    case "text/csv":
      return "csv";
    case "text/css":
      return "css";
    case "text/javascript":
      return "js";
    case "image/svg+xml":
      return "svg";
    case "image/png":
      return "png";
    case "font/woff2":
      return "woff2";
    case "text/plain":
      return "txt";
    default:
      return "bin";
  }
}

function recorded(response: Response): RecordedHeaders {
  const out: RecordedHeaders = {};
  for (const name of HEADERS) {
    const value = response.headers.get(name);
    if (value !== null) out[name] = value;
  }
  // R376: a font or an icon is kept by the browser, at an address that changes with its bytes; the
  // demo replays that header. Every other answer keeps the constant `no-store` (R53).
  const cache = response.headers.get("Cache-Control");
  if (cache !== null && cache !== SECURITY_HEADERS["Cache-Control"]) out["Cache-Control"] = cache;
  return out;
}

/**
 * Crawls `origin` from `/` and returns the manifest and the bodies. Throws `SnapshotError` for a
 * status other than 200 or 302 (R188) and for a limit passed (R189). Bodies are kept byte for byte,
 * except that every HTML view answered 200 loses its step links (R233) and, with `preview`, its
 * head gains the link preview tags.
 */
export async function crawl(
  origin: (request: Request) => Promise<Response>,
  limits: Limits = LIMITS,
  preview?: LinkPreview,
): Promise<Crawled> {
  const entries: Record<string, ManifestEntry> = {};
  const files = new Map<string, Uint8Array>();
  let counter = 0;
  // The manifest is one of the files.
  const store = (name: string, bytes: Uint8Array, label: string): string => {
    if (bytes.byteLength > limits.maxFileBytes) {
      throw new SnapshotError(`${label} is larger than the file limit`);
    }
    if (files.size + 2 > limits.maxFiles) {
      throw new SnapshotError("the snapshot would hold more files than the limit");
    }
    files.set(name, bytes);
    return name;
  };
  const get = (url: URL, theme?: "light" | "dark", line = false): Promise<Response> => {
    const cookies = [
      ...(theme === undefined ? [] : [`${THEME_COOKIE}=${theme}`]),
      ...(line ? [`${CHART_COOKIE}=line`] : []),
    ];
    return origin(
      new Request(`${BASE}${url.pathname}${url.search}`, {
        headers: cookies.length === 0 ? {} : { cookie: cookies.join("; ") },
      }),
    );
  };

  /**
   * The bytes to store for a view: an HTML page answered 200 loses its step links (R233) and gains
   * the preview's tags (R228).
   */
  const tagged = (bytes: Uint8Array, key: string, status: number, html: boolean): Uint8Array => {
    if (status !== 200 || !html) return bytes;
    const page = withoutSteps(new TextDecoder().decode(bytes));
    return new TextEncoder().encode(
      preview === undefined ? page : withLinkPreview(page, preview.origin, key),
    );
  };

  /** Fetches one key in its variants; returns the body of the plain one and its status. */
  const take = async (
    url: URL,
    key: string,
    expected: (status: number) => boolean,
  ): Promise<{ response: Response; body: Uint8Array }> => {
    const plain = await get(url);
    const body = new Uint8Array(await plain.arrayBuffer());
    if (!expected(plain.status)) {
      throw new SnapshotError(`${url.pathname} answered ${plain.status}`);
    }
    const headers = recorded(plain);
    const type = headers["Content-Type"] ?? "";
    const base = `${BODY_DIR}/${counter++}`;
    const ext = extension(type);
    const isHtml = type.split(";")[0]?.trim().toLowerCase() === "text/html";
    const keep = (name: string, bytes: Uint8Array): string =>
      store(name, tagged(bytes, key, plain.status, isHtml), url.pathname);
    const names: { -readonly [K in keyof ManifestEntry["files"]]: string } = {
      none: keep(`${base}.${ext}`, body),
    };
    if (isHtml) {
      for (const theme of ["light", "dark"] as const) {
        const response = await get(url, theme);
        const themed = new Uint8Array(await response.arrayBuffer());
        if (response.status !== plain.status) {
          throw new SnapshotError(`${url.pathname} answered ${response.status}`);
        }
        names[theme] = keep(`${base}.${theme}.${ext}`, themed);
      }
      // R312: a view with the chart type control is stored again for a reader who picked the line.
      if (plain.status === 200 && CHART_CONTROL.test(new TextDecoder().decode(body))) {
        const variants = [
          ["line", undefined],
          ["lightLine", "light"],
          ["darkLine", "dark"],
        ] as const;
        for (const [name, theme] of variants) {
          const response = await get(url, theme, true);
          if (response.status !== plain.status) {
            throw new SnapshotError(`${url.pathname} answered ${response.status}`);
          }
          const drawn = new Uint8Array(await response.arrayBuffer());
          names[name] = keep(`${base}.${name}.${ext}`, drawn);
        }
      }
    }
    entries[key] = { status: plain.status, headers, files: names };
    return { response: plain, body };
  };

  const seen = new Set<string>();
  const queue: URL[] = [];
  const enqueue = (url: URL | null): void => {
    if (url === null) return;
    const key = requestKey(url);
    if (seen.has(key)) return;
    seen.add(key);
    queue.push(new URL(`${BASE}${key}`));
  };

  enqueue(new URL("/", BASE));
  for (let next = queue.shift(); next !== undefined; next = queue.shift()) {
    const key = requestKey(next);
    const { response, body } = await take(next, key, (s) => s === 200 || s === 302);
    if (response.status === 302) {
      const location = response.headers.get("location");
      if (location !== null) enqueue(followable(location, next));
      continue;
    }
    if (!(response.headers.get("content-type") ?? "").toLowerCase().startsWith("text/html"))
      continue;
    const page = new TextDecoder().decode(body);
    for (const link of linksOf(page, next)) enqueue(link);
    // A switcher option is a view of its own: its answer is stored, and a 302 is followed.
    for (const target of formTargets(page, next)) enqueue(followable(target.href, next));
  }

  // R194's page: a path that cannot exist, under a key that cannot collide.
  await take(new URL(NOT_FOUND_PROBE, BASE), NOT_FOUND_KEY, (s) => s === 404);
  if (preview !== undefined) {
    // R229: no page links to the picture, so it is stored beside the crawled views.
    entries[CARD_PATH] = {
      status: 200,
      headers: { "Content-Type": "image/png", "X-Content-Type-Options": "nosniff" },
      files: { none: store(`${BODY_DIR}/${counter++}.png`, preview.card, CARD_PATH) },
    };
  }
  return { manifest: { version: 1, entries }, files };
}
