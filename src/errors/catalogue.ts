// Plain data: no I/O. Every error code Vigia writes lives here, once (R60).

export interface ErrorEntry {
  readonly title: string;
  readonly cause: string;
  readonly fix: string;
  /** A retired code stays here and is never given to another error. */
  readonly retired?: true;
}

/**
 * Ranges: V001-V099 settings, V100-V199 store, V200-V299 ingest and beacon,
 * V300-V399 dashboard and health, V400-V499 commands, V500-V599 push messages.
 */
export const CATALOGUE = {
  V001: {
    title: "A required setting is missing",
    cause: "Vigia needs this environment variable to start and it is not set",
    fix: "Set the variable, then start Vigia or run the command again",
  },
  V002: {
    title: "A setting has an invalid value",
    cause: "The value is empty or is not the kind of thing the setting takes",
    fix: "Give the setting a value of the right kind, then start Vigia again",
  },
  V003: {
    title: "The configuration file cannot be read",
    cause: "The configured path does not exist, is not a file or is not readable by Vigia",
    fix: "Check the path, that the file is mounted into the container and that Vigia may read it",
  },
  V004: {
    title: "The time zone setting is unknown",
    cause: "The configured time zone is not an IANA zone name this runtime knows",
    fix: "Set it to a zone name such as Europe/Lisbon or UTC",
  },
  V100: {
    title: "The store cannot be reached",
    cause: "The database file cannot be opened or is a symbolic link, or a probe of it failed",
    fix: "Check that the data folder exists, is writable and has free space, and that the store setting names the file itself, not a link, then restart Vigia",
  },
  V101: {
    title: "A write to the store failed",
    cause:
      "The database refused a write or could not empty its write-ahead log: the disk is full, read-only or the file is locked",
    fix: "Free disk space or fix the folder permissions; hits are not counted until writes work, and the log is emptied again once they do",
  },
  V102: {
    title: "A read from the store failed",
    cause: "The database refused a query or holds data Vigia cannot read",
    fix: "Restart Vigia; if it repeats, restore the store from a backup",
  },
  V103: {
    title: "The store is newer than this program",
    cause: "The store was last opened by a later version of Vigia; it is left untouched",
    fix: "Run that later version, or restore a backup made by this version",
  },
  V104: {
    title: "The site is already listed",
    cause: "A site with this hostname was added before",
    fix: "Use the listed site, or remove it first",
  },
  V105: {
    title: "The backup cannot be written",
    cause:
      "The backup file already exists, its folder is missing or not writable, the disk is full, or the file system has no hard links",
    fix: "Name a new file in a writable folder with free space on a file system with hard links, then run the backup again",
  },
  V200: {
    title: "A listener cannot be bound",
    cause: "The port is in use or Vigia may not listen on that address",
    fix: "Free the port or change the listen setting, then start Vigia again",
  },
  V201: {
    title: "An unexpected error while answering a hit",
    cause:
      "The ingest listener failed in a way it does not expect; the hit got 500 and was not counted",
    fix: "Report it with the log lines around this one; the listener keeps serving",
  },
  V300: {
    title: "A health source failed",
    cause: "A source the health answer reads threw an error, so that part of it is missing",
    fix: "Read the log lines around this one for the failing part, usually the store",
  },
  V301: {
    title: "A dashboard page failed",
    cause: "Reading the store or drawing the page threw, so the request got a server error",
    fix: "Read the log lines around this one and check the store with the health answer",
  },
  V400: {
    title: "The command was used wrongly",
    cause: "The command was given no argument, or one it does not take",
    fix: "Run it as shown in the usage line",
  },
  V500: {
    title: "A push service refused a message",
    cause: "The push service answered with a status that says the request itself is not accepted",
    fix: "Check VIGIA_PUSH_CONTACT and the clock of the server, then turn notifications off and on again on that device",
  },
  V501: {
    title: "A push service asked to wait",
    cause: "The push service answered that it is busy, limits its use or has an error of its own",
    fix: "Nothing to do unless it goes on for hours; the message is tried again",
  },
  V502: {
    title: "A push service did not answer",
    cause:
      "The name was not found, the connection failed, ended early or had a certificate that is not valid, or no answer came in 30 seconds",
    fix: "Check that Vigia may open connections to port 443, or set VIGIA_PUSH_PROXY; the message is tried again",
  },
  V503: {
    title: "The push proxy refused a message",
    cause: "The proxy does not allow the push service, or wants other credentials",
    fix: "Allow the push services on port 443 at the proxy and check the credentials in VIGIA_PUSH_PROXY; the message is tried again",
  },
  V504: {
    title: "The push proxy could not reach a push service",
    cause:
      "The proxy answered with an error of its own: the push service or the proxy's way out is down",
    fix: "Read the proxy's log if it goes on; the message is tried again",
  },
  V505: {
    title: "No answer in time through the push proxy",
    cause:
      "The proxy or the push service behind it gave no answer in 30 seconds; which one cannot be told",
    fix: "Check that the proxy works and can reach port 443 of the push services; the message is tried again",
  },
  V506: {
    title: "The connection through the push proxy ended early",
    cause:
      "The proxy or the push service closed the connection, sent something that is not an answer, or showed a certificate that is not valid",
    fix: "Check that the proxy takes CONNECT and passes TLS through untouched; the message is tried again",
  },
  V507: {
    title: "The push proxy cannot be reached",
    cause:
      "The proxy is down, its name or port in VIGIA_PUSH_PROXY is wrong, or its own certificate is not valid",
    fix: "Start the proxy or correct the setting; the message is tried again and never sent around the proxy",
  },
  V508: {
    title: "A device's push address is not allowed",
    cause: "The address is not one of a push service Vigia sends to",
    fix: "Turn notifications on again on that device, in Chrome, Edge, Firefox or Safari",
  },
  V509: {
    title: "A push message cannot be encrypted",
    cause: "The device's keys are not valid, or the message is longer than a push service takes",
    fix: "Turn notifications off and on again on that device; if it repeats, report it",
  },
} as const satisfies Record<string, ErrorEntry>;

export type ErrorCode = keyof typeof CATALOGUE;

export function entryOf(code: ErrorCode): ErrorEntry {
  return CATALOGUE[code];
}

/** A line reads: code, what happened, `Why:` the cause, `Fix:` the fix. */
export function errorLine(code: ErrorCode, what: string): string {
  const { cause, fix } = entryOf(code);
  return `${code} ${what}. Why: ${cause}. Fix: ${fix}.`;
}
