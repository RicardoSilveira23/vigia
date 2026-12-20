// R16: the page path as it is stored. Pure: takes the path and query as written in the page
// address, returns the stored path or a drop. Cleaning the result again changes nothing.
import type { DropReason } from "./drop";

export const MAX_PATH = 255;

export type CleanedPath =
  | { readonly ok: true; readonly path: string }
  | { readonly ok: false; readonly reason: DropReason };

// Characters that keep their percent form after decoding: they would change what the path means
// (a slash, a query or fragment mark, a percent, a backslash) or are not safe to show.
const KEEP_ENCODED = /[\p{Cc}%/?#\\"'>`{}|^\s\u2028\u2029\ufeff\ufffd]/u;

// The result is lower-cased afterwards (R16), so hex digits are written in lower case here.
function encodeChar(char: string): string {
  return encodeURIComponent(char).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16)}`);
}

/** Decode every run of %XX that is valid UTF-8, then re-encode the characters that must stay encoded. */
function decodeWhereSafe(raw: string): string {
  return raw.replace(/(?:%[0-9a-fA-F]{2})+/g, (run) => {
    // The run is whole %XX tokens: byte i is run.slice(3 * i, 3 * i + 3).
    const bytes = run.length / 3;
    let out = "";
    let at = 0;
    while (at < bytes) {
      // Greedy: the longest valid UTF-8 sequence at this byte (1 to 4 bytes), else keep the byte.
      let decoded: string | null = null;
      let used = 1;
      for (let n = Math.min(4, bytes - at); n >= 1; n -= 1) {
        try {
          decoded = decodeURIComponent(run.slice(3 * at, 3 * (at + n)));
          used = n;
          break;
        } catch {
          // Not valid UTF-8 at this length: try one byte fewer.
        }
      }
      if (decoded === null) {
        out += run.slice(3 * at, 3 * at + 3);
      } else {
        for (const char of decoded) out += KEEP_ENCODED.test(char) ? encodeChar(char) : char;
      }
      at += used;
    }
    return out;
  });
}

/** Cut to `max` UTF-16 units without splitting a surrogate pair or a %XX. */
function cut(text: string, max: number): string {
  if (text.length <= max) return text;
  let end = max;
  const code = text.charCodeAt(end - 1);
  if (code >= 0xd800 && code <= 0xdbff) end -= 1;
  const percent = text.lastIndexOf("%", end - 1);
  // A %XX that the cut would split starts at end - 2 or end - 1; MAX_PATH leaves end far above 2.
  if (percent >= end - 2) end = percent;
  return text.slice(0, end);
}

function stripTrailingSlashes(path: string): string {
  let end = path.length;
  while (end > 1 && path[end - 1] === "/") end -= 1;
  return path.slice(0, end);
}

/** The path part of a page address as written (`/a/b/?x=1#y`), without query or fragment. */
export function pathOf(address: string): string {
  const stop = address.search(/[?#]/);
  return stop === -1 ? address : address.slice(0, stop);
}

/** The query part of a page address as written, without the `?` and without the fragment. */
export function queryOf(address: string): string {
  const hash = address.indexOf("#");
  const noFragment = hash === -1 ? address : address.slice(0, hash);
  const mark = noFragment.indexOf("?");
  return mark === -1 ? "" : noFragment.slice(mark + 1);
}

export function cleanPath(address: string): CleanedPath {
  // Raw control characters go first, so removing them cannot join two halves of a %XX.
  const decoded = decodeWhereSafe(pathOf(address).replace(/\p{Cc}/gu, ""));
  if (decoded.includes("<")) return { ok: false, reason: "path" };
  const rooted = decoded.startsWith("/") ? decoded : `/${decoded}`;
  const lower = rooted.toLowerCase();
  const path = stripTrailingSlashes(cut(stripTrailingSlashes(lower), MAX_PATH));
  if (path === "/favicon.ico" || path === "/robots.txt") return { ok: false, reason: "path" };
  return { ok: true, path };
}
