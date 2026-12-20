// Settings of the dashboard listener (R48), from environment variables. Pure: takes the
// variables, returns the settings or throws an error whose message names the variable, never
// its value.
import {
  type Env,
  optional,
  portOf,
  SettingError,
  SHARED_SETTINGS,
  storePathOf,
  timeZoneOf,
} from "./common";

export type { Env };
/** The settings error, under the name the dashboard first gave it. */
export { portOf, SettingError as DashboardSettingError };

export const DASHBOARD_SETTINGS = {
  store: SHARED_SETTINGS.store,
  /** Address the dashboard binds to; default loopback. */
  address: "VIGIA_DASHBOARD_ADDRESS",
  /** Port of the dashboard listener; default 8081. */
  port: "VIGIA_DASHBOARD_PORT",
  /** Names a reverse proxy reaches the dashboard under, comma-separated; optional. */
  hosts: "VIGIA_DASHBOARD_HOSTS",
  timeZone: SHARED_SETTINGS.timeZone,
  /** Public origin of the ingest listener, put in the snippet (R49). Required. */
  ingestOrigin: "VIGIA_INGEST_ORIGIN",
} as const;

export const DEFAULT_DASHBOARD_ADDRESS = "127.0.0.1";
export const DEFAULT_DASHBOARD_PORT = 8081;

export interface DashboardSettings {
  readonly storePath: string;
  readonly address: string;
  readonly port: number;
  /** Extra names the Host header may carry (lower case); loopback and the address always pass. */
  readonly hosts: readonly string[];
  readonly timeZone: string;
  /** Origin the snippet loads count.js from, like `https://count.example.com`. */
  readonly ingestOrigin: string;
}

const HOST_NAME =
  /^(?=.{1,253}$)[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*$/;

/** An IPv4 or IPv6 address written out, or localhost. */
const ADDRESS = /^(?:localhost|(?:\d{1,3}\.){3}\d{1,3}|[0-9a-fA-F:]*:[0-9a-fA-F:.]*)$/;

const IPV4 = /^(?:\d{1,3}\.){3}\d{1,3}$/;
/** scheme://host[:port][/]: the host a DNS name, an IPv4 address or a bracketed IPv6 address. */
const ORIGIN = /^(https?):\/\/([a-z0-9.-]+|\[[0-9a-f:.]+\])(?::(\d{1,5}))?\/?$/;

/** Loopback names, where plain http is allowed for trying Vigia locally. */
function isLoopback(host: string): boolean {
  return host === "localhost" || host === "[::1]" || /^127\.(?:\d{1,3}\.){2}\d{1,3}$/.test(host);
}

/**
 * An https origin (http only on loopback) whose host is a DNS name or an IP literal, with an
 * optional port and nothing after it but an optional "/"; null otherwise. Nothing else gets in,
 * so the origin is safe to put into the snippet.
 */
export function originOf(text: string): string | null {
  const lower = text.toLowerCase();
  const match = ORIGIN.exec(lower);
  if (match === null) return null;
  const [, scheme, host = "", port] = match;
  if (!(HOST_NAME.test(host) || IPV4.test(host) || host.startsWith("["))) return null;
  if (port !== undefined && !(Number(port) >= 1 && Number(port) <= 65535)) return null;
  if (scheme === "http" && !isLoopback(host)) return null;
  try {
    return new URL(lower).origin;
  } catch {
    return null;
  }
}

export function readDashboardSettings(env: Env): DashboardSettings {
  const names = DASHBOARD_SETTINGS;
  const storePath = storePathOf(env);
  const address = optional(env, names.address) ?? DEFAULT_DASHBOARD_ADDRESS;
  if (!ADDRESS.test(address)) {
    throw new SettingError(
      "V002",
      names.address,
      `${names.address} is not an IP address or localhost`,
    );
  }
  const timeZone = timeZoneOf(env);
  const hostsText = optional(env, names.hosts);
  const hosts = hostsText === null ? [] : hostsText.split(",").map((h) => h.trim().toLowerCase());
  if (hosts.some((h) => !HOST_NAME.test(h))) {
    throw new SettingError(
      "V002",
      names.hosts,
      `${names.hosts} must be host names separated by commas`,
    );
  }
  const originText = optional(env, names.ingestOrigin);
  if (originText === null) {
    throw new SettingError("V001", names.ingestOrigin, `${names.ingestOrigin} is not set`);
  }
  const ingestOrigin = originOf(originText);
  if (ingestOrigin === null) {
    throw new SettingError(
      "V002",
      names.ingestOrigin,
      `${names.ingestOrigin} must be an https origin (http on loopback) without a path`,
    );
  }
  return {
    storePath,
    address,
    port: portOf(env, names.port) ?? DEFAULT_DASHBOARD_PORT,
    hosts,
    timeZone,
    ingestOrigin,
  };
}
