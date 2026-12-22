// R19: browser and system family, and screen-size class. Every result is a name from
// `lists/browsers.ts`; anything unknown is Other (Unknown for a size). The user agent is read
// here and never stored (I1).
import {
  BROWSER_PATTERNS,
  type Browser,
  SIZE_EDGES,
  type Size,
  SYSTEM_PATTERNS,
  type System,
} from "./lists/browsers";

/** Only this much of a user agent is read: real ones are shorter, and a pattern's time is bounded. */
export const MAX_USER_AGENT = 512;

const readable = (userAgent: string | null | undefined) =>
  (userAgent ?? "").slice(0, MAX_USER_AGENT);

export function classifyBrowser(userAgent: string | null | undefined): Browser {
  const ua = readable(userAgent);
  return BROWSER_PATTERNS.find(([, pattern]) => pattern.test(ua))?.[0] ?? "Other";
}

export function classifySystem(userAgent: string | null | undefined): System {
  const ua = readable(userAgent);
  return SYSTEM_PATTERNS.find(([, pattern]) => pattern.test(ua))?.[0] ?? "Other";
}

/** Phone under 768, Tablet to 1,023, Laptop to 1,439, Large screen from 1,440; else Unknown. */
export function classifySize(width: number | null | undefined): Size {
  if (typeof width !== "number" || !Number.isFinite(width) || width <= 0) return "Unknown";
  for (const [name, edge] of SIZE_EDGES) if (width < edge) return name;
  return "Large screen";
}
