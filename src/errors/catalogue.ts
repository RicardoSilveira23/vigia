// Plain data: no I/O. Every error code Vigia writes lives here, once (R205).
import { MAX_LABEL_LENGTH, MAX_PATH_LENGTH, MAX_WATCHED_PATHS } from "../config/limits";

/**
 * R368: what a page says when the newest hourly run failed with a code: one short cause, where
 * `{time}` stands for the time of the run, and one short fix. A refused token or permission adds
 * the one outside address a page may hold, the page where the token is made.
 */
export interface RunNotice {
  readonly cause: string;
  readonly fix: string;
  readonly link?: typeof TOKEN_PAGE;
}

/** R368: the page of the Cloudflare dashboard where API tokens are made; fixed, never built from a value. */
export const TOKEN_PAGE = "https://dash.cloudflare.com/profile/api-tokens";

export interface ErrorEntry {
  readonly title: string;
  readonly cause: string;
  readonly fix: string;
  /** R368: the notice of a code a run can store in the run log. */
  readonly notice?: RunNotice;
  /** R207: a retired code stays here and is never given to another error. */
  readonly retired?: true;
}

const SETTING_FILE = "Fix the setting in the configuration file named by VIGIA_CONFIG";

export const CATALOGUE = {
  V001: {
    title: "A required setting is missing",
    cause: "Vigia needs this environment variable to start and it is not set",
    fix: "Set the variable, VIGIA_CONFIG to the configuration file or VIGIA_DATA to the data folder, then start Vigia or run the command again",
  },
  V002: {
    title: "An environment setting is empty",
    cause: "The variable is set but holds nothing, so there is nothing to read",
    fix: "Give the variable its value, a path, or for VIGIA_CF_TOKEN the token itself, then start Vigia or run the command again",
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
  V100: {
    title: "The data store is not a SQLite database",
    cause:
      "The store file in the VIGIA_DATA folder has no SQLite header, so it is another file or is damaged",
    fix: "Point VIGIA_DATA at the right folder, or move the file away to start a new store, or restore a backup (see Backup in the README)",
  },
  V101: {
    title: "The data store is newer than this program",
    cause: "A newer version of Vigia wrote the store, and this version cannot read its layout",
    fix: "Run the newer version of Vigia, or restore a backup made by this version (see Backup in the README)",
  },
  V102: {
    title: "The data store cannot be opened",
    cause:
      "The VIGIA_DATA folder cannot be created or written, or the store in it could not be prepared",
    fix: "Check that nothing but a folder is in the way of the VIGIA_DATA path, that Vigia may write there and that the disk has free space, then restart",
  },
  V110: {
    title: "The backup target is not usable",
    cause: "The target is empty, is a folder, or sits in a folder that does not exist",
    fix: "Give a path for a new file inside a folder that exists",
  },
  V111: {
    title: "The backup target is the data store itself",
    cause: "Writing the copy there would overwrite the live store or a file SQLite keeps beside it",
    fix: "Give a path outside the VIGIA_DATA folder",
  },
  V112: {
    title: "The backup target already exists",
    cause: "Vigia does not overwrite a file unless it is told to",
    fix: "Give a new path, or add --force to replace the file",
  },
  V113: {
    title: "There is no data store to back up",
    cause: "The VIGIA_DATA folder holds no store file, or VIGIA_DATA points at the wrong folder",
    fix: "Point VIGIA_DATA at the folder Vigia stores its data in",
  },
  V114: {
    title: "The data store could not be read for the backup",
    cause:
      "The store file cannot be read by Vigia (permissions), is locked for longer than the backup waits, or is damaged",
    fix: "Check that Vigia may read the store file and run the backup again; if it keeps failing, stop Vigia and try once more, or restore an earlier backup (see Backup in the README)",
  },
  V115: {
    title: "The backup could not be written",
    cause: "The target folder is not writable or has no free space",
    fix: "Check that the target folder is writable and has free space, then run the backup again",
  },
  V200: {
    title: "Cloudflare did not answer in time",
    cause:
      "No answer arrived within the time Vigia waits for one, so the network or Cloudflare is slow",
    fix: "Nothing to do if the next hourly run succeeds; if it repeats, check that this machine can reach api.cloudflare.com and look at Cloudflare's status page",
    notice: {
      cause: "Cloudflare did not answer the {time} update in time.",
      fix: "The next run tries again.",
    },
  },
  V201: {
    title: "Cloudflare could not be reached",
    cause:
      "The request failed before an answer arrived: no network, a failed DNS lookup or a refused connection",
    fix: "Check that this machine or container can reach api.cloudflare.com over HTTPS; the next hourly run tries again",
    notice: {
      cause: "Cloudflare could not be reached for the {time} update.",
      fix: "Check that this machine can reach Cloudflare.",
    },
  },
  V202: {
    title: "Cloudflare answered with a server error",
    cause:
      "Cloudflare's API failed on its side (an HTTP 5xx status) and kept failing after the retries",
    fix: "Nothing to do on this side; look at Cloudflare's status page; the next hourly run tries again",
    notice: {
      cause: "Cloudflare failed on its side at the {time} update.",
      fix: "Nothing to do here; the next run tries again.",
    },
  },
  V203: {
    title: "Cloudflare refused the token",
    cause:
      "Cloudflare answered HTTP 401 or 403: the token is not valid, has expired, was revoked or deleted, or may not make this request",
    fix: "Check that the token is listed as active and has not expired on the API Tokens page of the Cloudflare dashboard (My Profile > API Tokens, or Manage Account > API Tokens); if not, roll it or create a new one with the permissions in the README, set VIGIA_CF_TOKEN or the file named by VIGIA_CF_TOKEN_FILE to the new token and restart Vigia",
    notice: {
      cause: "Cloudflare refused the token at the {time} update.",
      fix: "Make a new token with the permissions in the README.",
      link: TOKEN_PAGE,
    },
  },
  V204: {
    title: "Cloudflare reports missing access to a zone dataset",
    cause:
      "The token lacks the permission this dataset needs, or does not cover the site's zone, or the plan does not include the dataset",
    fix: "Make sure the token has the permission Zone > Analytics > Read for the site's zone: create a token on the API Tokens page of the Cloudflare dashboard (My Profile > API Tokens, or Manage Account > API Tokens, then Create Token), set VIGIA_CF_TOKEN or the file named by VIGIA_CF_TOKEN_FILE to it and restart Vigia; if the token already has it, the plan may not include the dataset and the data cannot be collected",
    notice: {
      cause: "Cloudflare refused the {time} update.",
      fix: "Its token needs “Analytics read”.",
      link: TOKEN_PAGE,
    },
  },
  V205: {
    title: "Cloudflare reports missing access to a browser analytics dataset",
    cause:
      "The token lacks the permission this dataset needs, or does not cover the account, or the plan does not include the dataset",
    fix: "Make sure the token has the permission Account > Account Analytics > Read for the account: create a token on the API Tokens page of the Cloudflare dashboard (My Profile > API Tokens, or Manage Account > API Tokens, then Create Token), set VIGIA_CF_TOKEN or the file named by VIGIA_CF_TOKEN_FILE to it and restart Vigia; if the token already has it, the plan may not include the dataset and the data cannot be collected",
    notice: {
      cause: "Cloudflare refused the {time} update.",
      fix: "Its token needs “Account Analytics read”.",
      link: TOKEN_PAGE,
    },
  },
  V206: {
    title: "Cloudflare limited the rate of queries",
    cause: "Cloudflare answered HTTP 429 or said the query budget is spent",
    fix: "Nothing to do; the next hourly run tries again, and a repeat means other programs use the same Cloudflare account's budget",
    notice: {
      cause: "Cloudflare limited the rate of the {time} update.",
      fix: "Nothing to do; the next run tries again.",
    },
  },
  V207: {
    title: "Cloudflare rejected the query",
    cause:
      "Cloudflare answered with an error for this query, or with an HTTP status Vigia does not expect",
    fix: "Wait for the next hourly run; if it repeats, report it, as Cloudflare may have changed the dataset",
    notice: {
      cause: "Cloudflare rejected a query of the {time} update.",
      fix: "If it happens again, report it.",
    },
  },
  V208: {
    title: "The query could not be built",
    cause: "A value in the query cannot be written as JSON, which is a fault in Vigia",
    fix: "Report it; the next hourly run tries again",
    notice: {
      cause: "A query of the {time} update could not be built.",
      fix: "Report it; the next run tries again.",
    },
  },
  V209: {
    title: "Cloudflare's answer does not have the expected shape",
    cause:
      "The answer is not JSON, or lacks a field Vigia needs, or a field holds a value of another kind",
    fix: "Wait for the next hourly run; if it repeats, report it, as Cloudflare may have changed the dataset",
    notice: {
      cause: "Cloudflare answered the {time} update in another shape.",
      fix: "If it happens again, report it.",
    },
  },
  V210: {
    title: "An answer reached the limit of groups",
    cause:
      "A query that returns at most a fixed number of groups got that many, so groups may be missing",
    fix: "Nothing is stored from this answer; if it repeats, report it, as the query needs a smaller period",
    notice: {
      cause: "An answer at the {time} update hit the limit of groups.",
      fix: "Nothing was stored; if it repeats, report it.",
    },
  },
  V211: {
    title: "An answer holds a group outside the days asked for",
    cause: "A group is dated before the first day asked for or is not a valid date",
    fix: "Nothing is stored from this answer; wait for the next hourly run, and if it repeats, report it",
    notice: {
      cause: "An answer at the {time} update held days not asked for.",
      fix: "Nothing was stored; if it repeats, report it.",
    },
  },
  V212: {
    title: "An answer holds the same day twice",
    cause: "Two groups carry the same date where there must be one per day",
    fix: "Nothing is stored from this answer; wait for the next hourly run, and if it repeats, report it",
    notice: {
      cause: "An answer at the {time} update held a day twice.",
      fix: "Nothing was stored; if it repeats, report it.",
    },
  },
  V213: {
    title: "There is nothing to fetch yet",
    cause: "Every day or hour Cloudflare still serves is already stored, or has not ended yet",
    fix: "Nothing to do; the next run fetches what has become complete",
    notice: {
      cause: "The {time} update found nothing new to fetch.",
      fix: "Nothing to do; the next run fetches the rest.",
    },
  },
  V214: {
    title: "The plan does not provide the dataset",
    cause:
      "Cloudflare reports the dataset or a field of it as disabled, absent or without history for this plan",
    fix: "Nothing to fix in Vigia; the dashboard shows the data as unavailable, and a plan that includes the dataset would make it appear",
    notice: {
      cause: "The plan does not provide data the {time} update asked for.",
      fix: "Nothing to fix in Vigia.",
    },
  },
  V215: {
    title: "The limits Cloudflare reports do not allow the query",
    cause:
      "The query would ask for too many fields, too old data or too long a period, or the limits answer could not be used",
    fix: "Wait for the next hourly run, which reads the limits again; if it repeats, report it",
    notice: {
      cause: "Cloudflare’s limits did not allow the {time} update.",
      fix: "The next run reads the limits again.",
    },
  },
  V216: {
    title: "Cloudflare found no zone or account for the tag",
    cause:
      "The answer holds no zone or account for the tag, so it is wrong or the token cannot see it",
    fix: "Check zoneTag and accountTag in the configuration file against the Cloudflare dashboard, and that the token covers that zone and account",
    notice: {
      cause: "Cloudflare found no zone or account at the {time} update.",
      fix: "Check zoneTag and accountTag in the settings.",
    },
  },
  V217: {
    title: "A dataset stopped unexpectedly",
    cause:
      "Something the dataset does not handle failed during its run, or a watched path has a star that configuration checks should have refused",
    fix: "Wait for the next hourly run; if it repeats, report it",
    notice: {
      cause: "The {time} update stopped unexpectedly.",
      fix: "Wait for the next run; if it repeats, report it.",
    },
  },
  V300: {
    title: "The dashboard could not read a request",
    cause: "The address of the request is not one Vigia can parse",
    fix: "Send the request again with a well-formed address; if a proxy builds it, check the proxy's settings",
  },
  V301: {
    title: "A query parameter is not valid",
    cause:
      "The parameter is repeated, missing, not allowed together with another parameter, or its value is not one the page takes",
    fix: "Start again from a link in the dashboard, or remove or correct the parameter the page names",
  },
  V302: {
    title: "The dashboard has no page at this address",
    cause: "The path is not a page of the dashboard",
    fix: "Follow a link from the overview",
  },
  V303: {
    title: "The site is not configured",
    cause: "The host name in the address is not one listed in sites",
    fix: "Add the site to sites in the configuration file, then restart",
  },
  V304: {
    title: "The request method is not served",
    cause: "The dashboard only reads, so it answers GET and HEAD requests only",
    fix: "Send a GET or HEAD request",
  },
  V305: {
    title: "The host name is not served here",
    cause: "The Host header of the request is not in allowedHosts",
    fix: "Add the name the browser or proxy sends to allowedHosts in the configuration file, then restart",
  },
  V306: {
    title: "The dashboard failed while answering a request",
    cause:
      "The dashboard failed while building the answer, such as when the data store cannot be read",
    fix: "Reload the page; if it repeats, check that the store files in the VIGIA_DATA folder are present and readable by Vigia, and report it",
  },
  V400: {
    title: "The command line is not used correctly",
    cause:
      "The command, an option or the number of arguments is not one Vigia takes, or an argument is missing",
    fix: "Run the command as its usage line shows",
  },
  V401: {
    title: "The preview port is not available",
    cause: "Another program already listens on the port the preview asked for",
    fix: "Set VIGIA_PREVIEW_PORT to another port, or stop the other program",
  },
  V402: {
    title: "The preview scale is not valid",
    cause: "VIGIA_PREVIEW_SCALE takes a whole number from 1 to 100000",
    fix: "Set VIGIA_PREVIEW_SCALE to a whole number in that range, or unset it",
  },
  V403: {
    title: "The preview store could not be removed",
    cause: "A file in the temporary store is still held open, or the system refused the removal",
    fix: "Remove the vigia-preview-* folder in the system temporary folder by hand; the next preview start also tries to",
  },
  V404: {
    title: "The preview could not start",
    cause:
      "The temporary store could not be made or seeded, or the system refused the port (reserved, or below 1024 for a user that is not root)",
    fix: "Try another VIGIA_PREVIEW_PORT and check that the system temporary folder is writable and has free space, then run the preview again",
  },
} as const satisfies Record<string, ErrorEntry>;

export type ErrorCode = keyof typeof CATALOGUE;

/** What the catalogue holds for a code, widened so `retired` can be read from any entry. */
export function entryOf(code: ErrorCode): ErrorEntry {
  return CATALOGUE[code];
}

/**
 * The code a failure reason gets when it has none, or one the catalogue lacks: the run stopped in
 * a way its dataset does not name (as the collection logs it).
 */
export const GENERAL_RUN_CODE = "V217" satisfies ErrorCode;

/** R368: the notice for a stored reason’s code; a reason without one, or with a code that has no notice, gets the general one. */
export function runNotice(code: ErrorCode | undefined): RunNotice {
  const own = code === undefined ? undefined : entryOf(code).notice;
  return own ?? (CATALOGUE[GENERAL_RUN_CODE].notice as RunNotice);
}

/** R211: `<code> <what>. Why: <cause>. Fix: <fix>.` The text of `what` is the caller's. */
export function errorLine(code: ErrorCode, what: string): string {
  const { cause, fix } = CATALOGUE[code];
  return `${code} ${what}. Why: ${cause}. Fix: ${fix}.`;
}
