// R14: is this hit from something that is not a person. Plain functions on values the listener
// has already read; nothing here touches a request.
import { CRAWLER_AGENTS } from "./lists/crawlers";

const WORDS = /bot|crawler|spider/i;

/** True when the user agent says it is not a person's browser. */
export function isBotUserAgent(userAgent: string | null | undefined): boolean {
  const ua = (userAgent ?? "").trim();
  if (ua.length < 10) return true;
  if (!ua.includes(" ") && !ua.includes("/")) return true;
  if (ua.includes("://")) return true;
  if (WORDS.test(ua)) return true;
  const lower = ua.toLowerCase();
  return CRAWLER_AGENTS.some((entry) => lower.includes(entry));
}

/**
 * True when any of the `Purpose`, `Sec-Purpose`, `X-Purpose` and `X-Moz` header values (pass the
 * ones present) asks for a prefetch, prerender or preview: nobody is looking at that page yet.
 */
export function isPrefetch(purposes: readonly (string | null | undefined)[]): boolean {
  return purposes.some((value) => /prefetch|prerender|preview/i.test(value ?? ""));
}
