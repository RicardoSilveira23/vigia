// Settings of the dashboard listener (R48), from environment variables. Pure: takes the
// variables, returns the settings or throws an error whose message names the variable, never
// its value.
import { type ErrorCode, errorLine } from "../errors/catalogue";
import { isTimeZone } from "../store/days";

export const DASHBOARD_SETTINGS = {
  /** Path of the SQLite store file. Required. */
  store: "VIGIA_STORE",
  /** Address the dashboard binds to; default loopback. */
  address: "VIGIA_DASHBOARD_ADDRESS",
  /** Port of the dashboard listener; default 8081. */
  port: "VIGIA_DASHBOARD_PORT",
  /** Names a reverse proxy reaches the dashboard under, comma-separated; optional. */
  hosts: "VIGIA_DASHBOARD_HOSTS",
  /** IANA time zone the day is cut in (R24); default UTC. */
  timeZone: "VIGIA_TIME_ZONE",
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

export type Env = Readonly<Record<string, string | undefined>>;

export class DashboardSettingError extends Error {
  override readonly name = "DashboardSettingError";
  constructor(
    readonly code: ErrorCode,
    readonly setting: string,
    what: string,
  ) {
    super(errorLine(code, what));
  }
}

const HOST_NAME =
  /^(?=.{1,253}$)[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*$/;

/** An IPv4 or IPv6 address written out, or localhost. */
const ADDRESS = /^(?:localhost|(?:\d{1,3}\.){3}\d{1,3}|[0-9a-fA-F:]*:[0-9a-fA-F:.]*)$/;

/** An http or https origin with nothing after it but an optional "/"; null otherwise. */
export function originOf(text: string): string | null {
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    return null;
  }
  const plain =
    (url.protocol === "https:" || url.protocol === "http:") &&
    url.username === "" &&
    url.password === "" &&
    url.pathname === "/" &&
    url.search === "" &&
    url.hash === "" &&
    !text.endsWith("?") &&
    !text.endsWith("#");
  return plain ? url.origin : null;
}

function optional(env: Env, name: string): string | null {
  const value = env[name];
  if (value === undefined) return null;
  const trimmed = value.trim();
  if (trimmed === "") throw new DashboardSettingError("V002", name, `${name} is set but empty`);
  return trimmed;
}

/** A port from 1 to 65535; `null` when unset. */
export function portOf(env: Env, name: string): number | null {
  const text = optional(env, name);
  if (text === null) return null;
  const port = /^\d{1,5}$/.test(text) ? Number(text) : Number.NaN;
  if (!(port >= 1 && port <= 65535)) {
    throw new DashboardSettingError("V002", name, `${name} is not a port number from 1 to 65535`);
  }
  return port;
}

export function readDashboardSettings(env: Env): DashboardSettings {
  const names = DASHBOARD_SETTINGS;
  const storePath = optional(env, names.store);
  if (storePath === null) {
    throw new DashboardSettingError("V001", names.store, `${names.store} is not set`);
  }
  const address = optional(env, names.address) ?? DEFAULT_DASHBOARD_ADDRESS;
  if (!ADDRESS.test(address)) {
    throw new DashboardSettingError(
      "V002",
      names.address,
      `${names.address} is not an IP address or localhost`,
    );
  }
  const timeZone = optional(env, names.timeZone) ?? "UTC";
  if (!isTimeZone(timeZone)) {
    throw new DashboardSettingError(
      "V004",
      names.timeZone,
      `${names.timeZone} names no known time zone`,
    );
  }
  const hostsText = optional(env, names.hosts);
  const hosts = hostsText === null ? [] : hostsText.split(",").map((h) => h.trim().toLowerCase());
  if (hosts.some((h) => !HOST_NAME.test(h))) {
    throw new DashboardSettingError(
      "V002",
      names.hosts,
      `${names.hosts} must be host names separated by commas`,
    );
  }
  const originText = optional(env, names.ingestOrigin);
  if (originText === null) {
    throw new DashboardSettingError("V001", names.ingestOrigin, `${names.ingestOrigin} is not set`);
  }
  const ingestOrigin = originOf(originText);
  if (ingestOrigin === null) {
    throw new DashboardSettingError(
      "V002",
      names.ingestOrigin,
      `${names.ingestOrigin} must be an http or https origin without a path`,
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
