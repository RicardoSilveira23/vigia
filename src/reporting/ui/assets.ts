// The dashboard's own files (R53): style sheet, script, font, icons and manifest, read once at
// start and served from memory with an ETag. Pages name them with a version made from their content,
// so a browser keeps them for good and a changed file has a new address. Nothing is fetched from
// anywhere else (I6).
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { brotliCompressSync, constants, gzipSync } from "node:zlib";
import * as figures from "./figures";

export interface Asset {
  readonly body: Uint8Array;
  /** Brotli and gzip bodies, compressed once at start; none for files already compressed. */
  readonly encoded?: { readonly br: Uint8Array; readonly gzip: Uint8Array };
  readonly type: string;
  readonly etag: string;
  /** Made from the content: `?v=<version>` names exactly this body. */
  readonly version: string;
}

const UI = import.meta.dir;
const FILES = join(import.meta.dir, "..", "assets");

/** The typeface: one variable file for every weight (R572). */
export const FONT_PRELOAD = "/assets/fonts/hanken-grotesk-latin.woff2";

const TOKENS = join(UI, "tokens.css");

/**
 * The colour of the bars around a page (R552): on a wide screen that of the page's ground, else the
 * panel's. A browser takes the first that fits, so the wide ones come first. Read from the tokens,
 * which alone hold colours and widths; a missing one stops the start.
 */
export const BAR_COLOURS: readonly { readonly media: string; readonly content: string }[] = (() => {
  const css = readFileSync(TOKENS, "utf8");
  const wide = /@media (\(min-width: \w+\)) \{/.exec(css)?.[1];
  return (["page", "panel"] as const).flatMap((name) => {
    const [, light, dark] =
      new RegExp(`--${name}: light-dark\\((#\\w+), (#\\w+)\\)`).exec(css) ?? [];
    if (wide === undefined || light === undefined || dark === undefined)
      throw new Error(`the tokens hold no colour --${name}`);
    const width = name === "page" ? `${wide} and ` : "";
    return [
      { media: `${width}(prefers-color-scheme: light)`, content: light },
      { media: `${width}(prefers-color-scheme: dark)`, content: dark },
    ];
  });
})();

/** Served path, the file (or files, joined) it comes from, and its type. */
const TABLE: readonly (readonly [string, readonly string[], string])[] = [
  ["/assets/app.css", [TOKENS, join(UI, "app.css")], "text/css; charset=utf-8"],
  ["/assets/app.js", [join(FILES, "app.js")], "text/javascript; charset=utf-8"],
  // At the root, so that its scope is the whole dashboard; asked for without a version.
  ["/worker.js", [join(FILES, "worker.js")], "text/javascript; charset=utf-8"],
  [FONT_PRELOAD, [join(FILES, "fonts", "hanken-grotesk-latin.woff2")], "font/woff2"],
  ["/favicon.svg", [join(FILES, "icons", "favicon.svg")], "image/svg+xml"],
  ["/icon.svg", [join(FILES, "icons", "icon.svg")], "image/svg+xml"],
  ["/icon-192.png", [join(FILES, "icons", "icon-192.png")], "image/png"],
  ["/icon-512.png", [join(FILES, "icons", "icon-512.png")], "image/png"],
  ["/apple-touch-icon.png", [join(FILES, "icons", "apple-touch-icon.png")], "image/png"],
  [
    "/manifest.webmanifest",
    [join(FILES, "manifest.webmanifest")],
    "application/manifest+json; charset=utf-8",
  ],
];

/**
 * The figures and words the script writes as the server does: `figures.ts` itself, its types and its
 * exports taken off, as the one name `figures` before the script.
 */
function sharedFigures(): string {
  const source = readFileSync(join(UI, "figures.ts"), "utf8");
  const script = new Bun.Transpiler({ loader: "ts" }).transformSync(source);
  const body = script.replace(/^export (?=function|const)/gm, "");
  return `const figures = (() => {\n${body}return { ${Object.keys(figures).join(", ")} };\n})();\n`;
}

/** Text types gain from compression; fonts and PNGs are compressed already. */
const COMPRESSIBLE = /^(text\/|image\/svg\+xml|application\/manifest\+json)/;

function compress(body: Uint8Array): { br: Uint8Array; gzip: Uint8Array } {
  return {
    br: new Uint8Array(
      brotliCompressSync(body, { params: { [constants.BROTLI_PARAM_QUALITY]: 11 } }),
    ),
    gzip: new Uint8Array(gzipSync(body, { level: 9 })),
  };
}

function joined(paths: readonly string[]): Uint8Array {
  const parts = paths.map((p) => readFileSync(p));
  if (parts.length === 1) return new Uint8Array(parts[0] as Buffer);
  return new Uint8Array(Buffer.concat(parts.flatMap((p) => [p, Buffer.from("\n")])));
}

const FONT_URL = /url\("\.\.(\/assets\/fonts\/[^"]+)"\)/g;

let loaded: ReadonlyMap<string, Asset> | undefined;

/** Every asset by its served path. Throws when a file is missing, so a broken build fails at start. */
export function loadAssets(): ReadonlyMap<string, Asset> {
  loaded ??= readAssets();
  return loaded;
}

/** An asset's address with its version, as pages name it. */
export function assetHref(path: string): string {
  const asset = loadAssets().get(path);
  if (asset === undefined) throw new Error(`no asset at ${path}`);
  return `${path}?v=${asset.version}`;
}

function readAssets(): ReadonlyMap<string, Asset> {
  const assets = new Map<string, Asset>();
  const versionOf = (body: Uint8Array) => Bun.hash(body).toString(36);
  // The style sheet names each font as the pages preload it, version and all: one download.
  const withFonts = (css: Uint8Array) =>
    new TextEncoder().encode(
      new TextDecoder().decode(css).replace(FONT_URL, (_whole, path: string) => {
        const font = TABLE.find(([served]) => served === path);
        if (font === undefined) throw new Error(`no font at ${path}`);
        return `url("${path}?v=${versionOf(joined(font[1]))}")`;
      }),
    );
  const withFigures = (script: Uint8Array) =>
    new Uint8Array(Buffer.concat([Buffer.from(sharedFigures()), script]));
  for (const [path, files, type] of TABLE) {
    const own = joined(files);
    const body = type.startsWith("text/css")
      ? withFonts(own)
      : path === "/assets/app.js"
        ? withFigures(own)
        : own;
    const version = versionOf(body);
    const etag = `"${version}"`;
    assets.set(
      path,
      COMPRESSIBLE.test(type)
        ? { body, type, etag, version, encoded: compress(body) }
        : { body, type, etag, version },
    );
  }
  return assets;
}
