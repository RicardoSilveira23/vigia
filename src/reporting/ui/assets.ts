// The dashboard's own files (R53): style sheet, script, fonts, icons and manifest, read once at
// start and served from memory with an ETag. Nothing is fetched from anywhere else (I6).
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { brotliCompressSync, constants, gzipSync } from "node:zlib";

export interface Asset {
  readonly body: Uint8Array;
  /** Brotli and gzip bodies, compressed once at start; none for files already compressed. */
  readonly encoded?: { readonly br: Uint8Array; readonly gzip: Uint8Array };
  readonly type: string;
  readonly etag: string;
}

const UI = import.meta.dir;
const FILES = join(import.meta.dir, "..", "assets");

export const FONT_PRELOAD = [
  "/assets/fonts/inter-latin-400-normal.woff2",
  "/assets/fonts/inter-latin-600-normal.woff2",
] as const;

/** Served path, the file (or files, joined) it comes from, and its type. */
const TABLE: readonly (readonly [string, readonly string[], string])[] = [
  ["/assets/app.css", [join(UI, "tokens.css"), join(UI, "app.css")], "text/css; charset=utf-8"],
  ["/assets/app.js", [join(FILES, "app.js")], "text/javascript; charset=utf-8"],
  [FONT_PRELOAD[0], [join(FILES, "fonts", "inter-latin-400-normal.woff2")], "font/woff2"],
  [FONT_PRELOAD[1], [join(FILES, "fonts", "inter-latin-600-normal.woff2")], "font/woff2"],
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

/** Every asset by its served path. Throws when a file is missing, so a broken build fails at start. */
export function loadAssets(): ReadonlyMap<string, Asset> {
  const assets = new Map<string, Asset>();
  for (const [path, files, type] of TABLE) {
    const body = joined(files);
    const etag = `"${Bun.hash(body).toString(36)}"`;
    assets.set(
      path,
      COMPRESSIBLE.test(type)
        ? { body, type, etag, encoded: compress(body) }
        : { body, type, etag },
    );
  }
  return assets;
}
