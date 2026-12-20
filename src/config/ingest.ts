// Settings of the ingest listener (R20, R24), from environment variables. Pure: takes the
// variables, returns the settings or throws a SettingError whose message names the variable,
// never its value.
import { isIP } from "node:net";
import {
  type Env,
  optional,
  portOf,
  SettingError,
  SHARED_SETTINGS,
  storePathOf,
  timeZoneOf,
} from "./common";

export { type Env, SettingError };

export const INGEST_SETTINGS = {
  store: SHARED_SETTINGS.store,
  /** Port of the ingest listener (R10); default 8080. */
  ingestPort: "VIGIA_INGEST_PORT",
  /** Address the ingest listener binds to, an IP literal; default all interfaces. */
  ingestHost: "VIGIA_INGEST_HOST",
  /** Request header holding the client address, set by the proxy in front (R20). */
  addressHeader: "VIGIA_ADDRESS_HEADER",
  /** Request header holding the two-letter country code, set by the proxy in front (R20). */
  countryHeader: "VIGIA_COUNTRY_HEADER",
  timeZone: SHARED_SETTINGS.timeZone,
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

/** An HTTP header name: an RFC 9110 token. */
const HEADER_NAME = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]{1,64}$/;

function headerName(env: Env, name: string): string | null {
  const value = optional(env, name);
  if (value === null) return null;
  if (!HEADER_NAME.test(value)) {
    throw new SettingError("V002", name, `${name} is not a valid header name`);
  }
  return value.toLowerCase();
}

export function readIngestSettings(env: Env): IngestSettings {
  const names = INGEST_SETTINGS;
  const storePath = storePathOf(env);
  const ingestPort = portOf(env, names.ingestPort) ?? DEFAULT_INGEST_PORT;
  const ingestHost = optional(env, names.ingestHost);
  if (ingestHost !== null && isIP(ingestHost) === 0) {
    throw new SettingError("V002", names.ingestHost, `${names.ingestHost} is not an IP address`);
  }
  return {
    storePath,
    ingestPort,
    ingestHost,
    addressHeader: headerName(env, names.addressHeader),
    countryHeader: headerName(env, names.countryHeader),
    timeZone: timeZoneOf(env),
  };
}
