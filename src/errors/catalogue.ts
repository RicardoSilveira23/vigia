// Plain data: no I/O. Every error code Vigia writes lives here, once (R205).
import { MAX_LABEL_LENGTH, MAX_PATH_LENGTH, MAX_WATCHED_PATHS } from "../config/limits";

export interface ErrorEntry {
  readonly title: string;
  readonly cause: string;
  readonly fix: string;
  /** R207: a retired code stays here and is never given to another error. */
  readonly retired?: true;
}

const SETTING_FILE = "Fix the setting in the configuration file named by VIGIA_CONFIG";

export const CATALOGUE = {
  V001: {
    title: "A required setting is missing",
    cause: "Vigia needs this environment variable to start and it is not set",
    fix: "Set the variable, VIGIA_CONFIG to the configuration file or VIGIA_DATA to the data folder, then restart",
  },
  V002: {
    title: "An environment setting is empty",
    cause: "The variable is set but holds nothing, so there is nothing to read",
    fix: "Give the variable its value, a path or for VIGIA_CF_TOKEN the token itself, then restart",
  },
  V003: {
    title: "The configuration file cannot be read",
    cause: "The path in VIGIA_CONFIG does not exist, is not a file or is not readable by Vigia",
    fix: "Check the path, that the file is mounted into the container and that Vigia may read it",
  },
  V004: {
    title: "The configuration file is not a JSON object",
    cause: "The file is not valid JSON, or its top level is not an object",
    fix: "Make the file one JSON object, as in the example configuration, and restart",
  },
  V005: {
    title: "A configuration key is not known",
    cause: "The key is not one Vigia reads, often a typing error",
    fix: "Remove the key or correct its spelling, as in the example configuration",
  },
  V006: {
    title: "A configuration key is missing",
    cause: "The key is required and the file does not have it",
    fix: "Add the key to the configuration file, as in the example configuration",
  },
  V007: {
    title: "A tag is not 32 lowercase hexadecimal characters",
    cause: "Cloudflare tags are 32 characters of 0-9 and a-f",
    fix: "Copy the tag again from the Cloudflare dashboard, in lowercase, without spaces",
  },
  V008: {
    title: "A host name is not a lowercase DNS host name",
    cause: "The value has a character, a label or a length a DNS host name cannot have",
    fix: "Write the host name in lowercase letters, digits, hyphens and dots, without scheme or port",
  },
  V009: {
    title: "A setting has the wrong shape",
    cause:
      "The value is not the kind of thing the setting takes, such as an object or a non-empty list",
    fix: `${SETTING_FILE}, so it matches the example configuration`,
  },
  V010: {
    title: "A configuration entry is listed twice",
    cause: "Two entries name the same site, or the same site and path",
    fix: "Remove the later entry",
  },
  V011: {
    title: "A watched path names a site that is not configured",
    cause: "The site of a watched path must be the host name of an entry in sites",
    fix: "Use a host name from sites, or add the site to sites",
  },
  V012: {
    title: "A watched path is not a valid URL path",
    cause: `A path starts with /, has at most ${MAX_PATH_LENGTH} characters, holds no ?, # or control character, and may end in * only`,
    fix: "Rewrite the path to follow those rules",
  },
  V013: {
    title: "A watched path label is not valid",
    cause: `A label is a non-empty string of at most ${MAX_LABEL_LENGTH} characters`,
    fix: "Give the path a short, non-empty label",
  },
  V014: {
    title: "Too many watched paths",
    cause: `Vigia keeps counts for at most ${MAX_WATCHED_PATHS} watched paths`,
    fix: "Remove entries from watchedPaths, or use a * path to cover several",
  },
  V015: {
    title: "The listen address is not an IP address",
    cause: "The server binds an IP address, not a host name",
    fix: "Write an IPv4 or IPv6 address such as 127.0.0.1; use 0.0.0.0 only inside a container whose port is published on loopback",
  },
  V016: {
    title: "The listen port is not a port number",
    cause: "A port is a whole number from 1 to 65535, written as a number and not as text",
    fix: "Write the port as a whole number from 1 to 65535",
  },
  V017: {
    title: "An allowed host is not a host name or an IP address",
    cause: "Entries of allowedHosts are compared with the Host header of each request",
    fix: "Write each entry as a lowercase DNS host name or an IP address, without scheme or port",
  },
  V020: {
    title: "Two token settings are given",
    cause: "Vigia reads the token from one place only, and both variables are set",
    fix: "Unset one of VIGIA_CF_TOKEN and VIGIA_CF_TOKEN_FILE, then restart",
  },
  V021: {
    title: "No token setting is given",
    cause: "Vigia cannot read Cloudflare without an API token",
    fix: "Set VIGIA_CF_TOKEN_FILE to a file holding the token, or VIGIA_CF_TOKEN to the token",
  },
  V022: {
    title: "The token is not printable ASCII without whitespace",
    cause: "A token is one run of visible characters, so a stray quote or line break breaks it",
    fix: "Copy the token again, with no quotes or spaces, or save it alone in its file",
  },
  V023: {
    title: "The token file cannot be read",
    cause: "The path in VIGIA_CF_TOKEN_FILE does not exist, is not a file or is not readable",
    fix: "Check the path, that the file is mounted into the container and that Vigia may read it",
  },
  V024: {
    title: "The token file is empty",
    cause: "The file named by VIGIA_CF_TOKEN_FILE holds no token, only blank space",
    fix: "Put the API token in the file, alone on one line, then restart",
  },
  V040: {
    title: "The listen address cannot be bound",
    cause:
      "Another program uses the port, the address does not belong to this machine, or the system refuses the port (below 1024 for a user that is not root)",
    fix: "Free the port, pick another one above 1023, or change listen in the configuration file, then restart",
  },
  V050: {
    title: "Shutdown did not finish cleanly",
    cause:
      "The server or the collector failed while stopping, so the store may not have been closed cleanly",
    fix: "Check the free space and the permissions of the VIGIA_DATA folder, then restart; the store recovers on start",
  },
  V051: {
    title: "A collection run failed unexpectedly",
    cause: "Something outside the datasets' own error handling stopped the run",
    fix: "Check the free space and the permissions of the VIGIA_DATA folder, then wait for the next hourly run; if it repeats, report it",
  },
  V400: {
    title: "The explain command was given nothing to read",
    cause: "explain looks for codes in its arguments, or in standard input for -",
    fix: "Give it a code, a log line, or - to read a log from standard input",
  },
} as const satisfies Record<string, ErrorEntry>;

export type ErrorCode = keyof typeof CATALOGUE;

/** What the catalogue holds for a code, widened so `retired` can be read from any entry. */
export function entryOf(code: ErrorCode): ErrorEntry {
  return CATALOGUE[code];
}

/** R211: `<code> <what>. Why: <cause>. Fix: <fix>.` The text of `what` is the caller's. */
export function errorLine(code: ErrorCode, what: string): string {
  const { cause, fix } = CATALOGUE[code];
  return `${code} ${what}. Why: ${cause}. Fix: ${fix}.`;
}
