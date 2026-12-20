// Settings come from environment variables. Pure: takes the variables, returns the settings or
// throws a SettingError whose message names the variable, never its value.
import { isIP } from "node:net";
import type { ErrorCode } from "../errors/catalogue";
import { isTimeZone } from "../store/days";

export const SETTINGS = {
  /** Path of the SQLite store file. Required. */
  store: "VIGIA_STORE",
  /** Port of the ingest listener (R10); default 8080. */
  ingestPort: "VIGIA_INGEST_PORT",
  /** Address the ingest listener binds to, an IP literal; default all interfaces. */
  ingestHost: "VIGIA_INGEST_HOST",
  /** Request header holding the client address, set by the proxy in front (R20). */
  addressHeader: "VIGIA_ADDRESS_HEADER",
  /** Request header holding the two-letter country code, set by the proxy in front (R20). */
  countryHeader: "VIGIA_COUNTRY_HEADER",
  /** IANA time zone the day is cut in (R24); default UTC. */
  timeZone: "VIGIA_TIME_ZONE",
} as const;

export const DEFAULT_INGEST_PORT = 8080;

export interface IngestSettings {
  readonly storePath: string;
  readonly ingestPort: number;
  /** IP address to bind, or null for all interfaces. */
  readonly ingestHost: string | null;
  /** Lower-case header name, or null to use the socket address. */
  readonly addressHeader: string | null;
  /** Lower-case header name, or null to count every country as Unknown. */
  readonly countryHeader: string | null;
  readonly timeZone: string;
}

export type Env = Readonly<Record<string, string | undefined>>;

export class SettingError extends Error {
  override readonly name = "SettingError";
  readonly code: ErrorCode;
  readonly setting: string;

  constructor(code: ErrorCode, setting: string, message: string) {
    super(`${message} (${code})`);
    this.code = code;
    this.setting = setting;
  }
}

/** An HTTP header name: an RFC 9110 token. */
const HEADER_NAME = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]{1,64}$/;

function optional(env: Env, name: string): string | null {
  const value = env[name];
  if (value === undefined) return null;
  const trimmed = value.trim();
  if (trimmed === "") throw new SettingError("V002", name, `${name} is set but empty`);
  return trimmed;
}

function headerName(env: Env, name: string): string | null {
  const value = optional(env, name);
  if (value === null) return null;
  if (!HEADER_NAME.test(value)) {
    throw new SettingError("V002", name, `${name} is not a valid header name`);
  }
  return value.toLowerCase();
}

export function readIngestSettings(env: Env): IngestSettings {
  const storePath = optional(env, SETTINGS.store);
  if (storePath === null) {
    throw new SettingError("V001", SETTINGS.store, `${SETTINGS.store} is not set`);
  }

  const portText = optional(env, SETTINGS.ingestPort);
  let ingestPort = DEFAULT_INGEST_PORT;
  if (portText !== null) {
    ingestPort = /^\d{1,5}$/.test(portText) ? Number(portText) : Number.NaN;
    if (!(ingestPort >= 1 && ingestPort <= 65535)) {
      throw new SettingError(
        "V002",
        SETTINGS.ingestPort,
        `${SETTINGS.ingestPort} is not a port number from 1 to 65535`,
      );
    }
  }

  const ingestHost = optional(env, SETTINGS.ingestHost);
  if (ingestHost !== null && isIP(ingestHost) === 0) {
    throw new SettingError(
      "V002",
      SETTINGS.ingestHost,
      `${SETTINGS.ingestHost} is not an IP address`,
    );
  }

  const timeZone = optional(env, SETTINGS.timeZone) ?? "UTC";
  if (!isTimeZone(timeZone)) {
    throw new SettingError(
      "V004",
      SETTINGS.timeZone,
      `${SETTINGS.timeZone} names no known time zone`,
    );
  }

  return {
    storePath,
    ingestPort,
    ingestHost,
    addressHeader: headerName(env, SETTINGS.addressHeader),
    countryHeader: headerName(env, SETTINGS.countryHeader),
    timeZone,
  };
}
