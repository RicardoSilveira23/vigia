// R8: `/count.js`, compressed once at start (gzip and Brotli), with an ETag and a day's cache.
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { brotliCompressSync, constants, gzipSync } from "node:zlib";

/** Where the beacon script lives in the source tree. */
export const SCRIPT_PATH = new URL("../beacon/count.js", import.meta.url);

// TODO(#321): the beacon ticket adds src/beacon/count.js; until then this stands in for it.
export const PLACEHOLDER_SCRIPT = "/* Vigia count script: not built yet */\n";

export const SCRIPT_MAX_AGE = 86_400;

type Encoding = "br" | "gzip" | "identity";

export interface CountScript {
  readonly etag: string;
  readonly bodies: Readonly<Record<Encoding, Uint8Array>>;
}

export function compileScript(source: string): CountScript {
  const identity = new TextEncoder().encode(source);
  const hash = createHash("sha256").update(identity).digest("base64url").slice(0, 22);
  return {
    // One tag for every encoding, so weak: the bytes differ, the script does not.
    etag: `W/"${hash}"`,
    bodies: {
      identity,
      gzip: new Uint8Array(gzipSync(identity, { level: 9 })),
      br: new Uint8Array(
        brotliCompressSync(identity, {
          params: {
            [constants.BROTLI_PARAM_QUALITY]: constants.BROTLI_MAX_QUALITY,
            [constants.BROTLI_PARAM_SIZE_HINT]: identity.byteLength,
          },
        }),
      ),
    },
  };
}

/** The script from `src/beacon/count.js`, or the placeholder while that file does not exist. */
export function loadScript(path: URL = SCRIPT_PATH): CountScript {
  return compileScript(existsSync(path) ? readFileSync(path, "utf8") : PLACEHOLDER_SCRIPT);
}

/** The best encoding the client accepts: Brotli, then gzip, else none. `q=0` refuses one. */
export function pickEncoding(acceptEncoding: string | null): Encoding {
  const accepted = new Set<string>();
  for (const part of (acceptEncoding ?? "").slice(0, 256).split(",")) {
    const [name = "", ...params] = part.trim().toLowerCase().split(";");
    const q = params.map((p) => p.trim()).find((p) => p.startsWith("q="));
    if (q !== undefined && !(Number(q.slice(2)) > 0)) continue;
    accepted.add(name.trim());
  }
  if (accepted.has("br")) return "br";
  if (accepted.has("gzip")) return "gzip";
  return "identity";
}

function matches(ifNoneMatch: string, etag: string): boolean {
  const opaque = etag.slice(2);
  return ifNoneMatch
    .split(",")
    .map((tag) => tag.trim())
    .some((tag) => tag === "*" || tag === etag || tag === opaque);
}

export function scriptResponse(script: CountScript, headers: Headers): Response {
  const common: Record<string, string> = {
    "cache-control": `public, max-age=${SCRIPT_MAX_AGE}`,
    etag: script.etag,
    vary: "Accept-Encoding",
    "cross-origin-resource-policy": "cross-origin",
    "x-content-type-options": "nosniff",
  };
  const ifNoneMatch = headers.get("if-none-match");
  if (ifNoneMatch !== null && matches(ifNoneMatch, script.etag)) {
    return new Response(null, { status: 304, headers: common });
  }
  const encoding = pickEncoding(headers.get("accept-encoding"));
  const response = new Response(script.bodies[encoding], {
    status: 200,
    headers: { ...common, "content-type": "text/javascript; charset=utf-8" },
  });
  if (encoding !== "identity") response.headers.set("content-encoding", encoding);
  return response;
}
