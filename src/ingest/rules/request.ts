// R20 (parsing only): the country and the client address from header values the listener has
// already read. The settings that name the headers belong to the listener.
import { isIP } from "node:net";

export const UNKNOWN_COUNTRY = "Unknown";

/** Two letters, upper case; anything else (absent, `XX`, `T1`, a word) is Unknown. */
export function parseCountry(value: string | null | undefined): string {
  const code = (value ?? "").trim().toUpperCase();
  if (!/^[A-Z]{2}$/.test(code) || code === "XX") return UNKNOWN_COUNTRY;
  return code;
}

/**
 * The client address: the first entry of the configured header's value when it is an IP address
 * (a proxy list such as `a, b` yields `a`), else the socket address.
 */
export function parseClientAddress(
  headerValue: string | null | undefined,
  socketAddress: string,
): string {
  const first =
    (headerValue ?? "")
      .split(",")[0]
      ?.trim()
      .replace(/^\[|\]$/g, "") ?? "";
  return isIP(first) !== 0 ? first : socketAddress;
}
