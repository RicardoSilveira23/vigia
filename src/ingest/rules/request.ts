// R20 (parsing only): the country and the client address from header values the listener has
// already read. The settings that name the headers belong to the listener.
import { isIP } from "node:net";

export const UNKNOWN_COUNTRY = "Unknown";

/** Two letters, upper case; anything else (absent, `XX`, `T1`, a word) is Unknown. */
export function parseCountry(value: string | null | undefined): string {
  if (value == null) return UNKNOWN_COUNTRY;
  const code = value.trim().toUpperCase();
  if (!/^[A-Z]{2}$/.test(code) || code === "XX") return UNKNOWN_COUNTRY;
  return code;
}

/**
 * The client address: the last entry of the configured header's value when it is an IP address,
 * else the socket address. In a proxy list such as `a, b` the client can write `a`; only the
 * last entry, added by the nearest proxy, can be trusted.
 */
export function parseClientAddress(
  headerValue: string | null | undefined,
  socketAddress: string,
): string {
  if (headerValue == null) return socketAddress;
  const last = headerValue
    .slice(headerValue.lastIndexOf(",") + 1)
    .trim()
    .replace(/^\[|\]$/g, "");
  return isIP(last) !== 0 ? last : socketAddress;
}
