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
}

const HOST_NAME =
  /^(?=.{1,253}$)[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*$/;

/** An IPv4 or IPv6 address written out, or localhost. */
const ADDRESS = /^(?:localhost|(?:\d{1,3}\.){3}\d{1,3}|[0-9a-fA-F:]*:[0-9a-fA-F:.]*)$/;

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
  return {
    storePath,
    address,
    port: portOf(env, names.port) ?? DEFAULT_DASHBOARD_PORT,
    hosts,
    timeZone,
  };
}
