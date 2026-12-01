// The reader's theme pick (R177 to R182): a cookie read on the server, written as a class on the
// root element, and the link that sets it. Pure functions; the handler does the I/O.

import type { Theme } from "./layout";

export const THEME_COOKIE = "vigia-theme";
const YEAR_SECONDS = 365 * 24 * 3600;

export function isTheme(value: string | null | undefined): value is Theme {
  return value === "light" || value === "dark";
}

/** R179, R181: the pick in a Cookie header; any other value, or no cookie, is no pick. */
export function themeOf(cookieHeader: string | null): Theme | null {
  if (cookieHeader === null) return null;
  for (const part of cookieHeader.split(";")) {
    const at = part.indexOf("=");
    if (at < 0 || part.slice(0, at).trim() !== THEME_COOKIE) continue;
    const value = part.slice(at + 1).trim();
    // The first cookie of that name decides; a value that is not one of the two is ignored.
    return isTheme(value) ? value : null;
  }
  return null;
}

/** R179: the one Set-Cookie of the program; the value is one of two words. */
export function themeCookie(theme: Theme): string {
  return `${THEME_COOKIE}=${theme}; Path=/; Max-Age=${YEAR_SECONDS}; SameSite=Lax; HttpOnly`;
}

/**
 * R182: where the theme link returns to. Only a path on this origin is kept: one slash and then
 * anything but a slash or a backslash, no control character, no backslash. The result is the path and
 * query as a URL parser writes them (ASCII), so it is safe in a Location header. Anything else is the overview.
 */
export function safeBack(value: string | null): string {
  if (value === null || value.length > 2048) return "/";
  if (!value.startsWith("/") || value[1] === "/" || value[1] === "\\") return "/";
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    // A backslash or a control character: a browser may read it as a slash, or it ends the header.
    if (code === 0x5c || code <= 0x1f || (code >= 0x7f && code <= 0x9f)) return "/";
  }
  try {
    const parsed = new URL(value, "http://origin.invalid");
    if (parsed.origin !== "http://origin.invalid") return "/";
    // The parser removes dot segments, so "/.//host" comes out as "//host": check what is returned.
    const back = `${parsed.pathname}${parsed.search}`;
    return back.startsWith("//") || back.startsWith("/\\") ? "/" : back;
  } catch {
    return "/";
  }
}
