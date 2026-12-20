// What every settings reader shares: the error, optional values, ports, the store path and the
// time zone. Pure: errors name the variable, never its value.
import { type ErrorCode, errorLine } from "../errors/catalogue";
import { isTimeZone } from "../store/days";

export type Env = Readonly<Record<string, string | undefined>>;

/** Read by every listener: one store, one time zone. */
export const SHARED_SETTINGS = {
  /** Path of the SQLite store file. Required. */
  store: "VIGIA_STORE",
  /** IANA time zone the day is cut in (R24); default UTC. */
  timeZone: "VIGIA_TIME_ZONE",
} as const;

export class SettingError extends Error {
  override readonly name = "SettingError";
  constructor(
    readonly code: ErrorCode,
    readonly setting: string,
    what: string,
  ) {
    super(errorLine(code, what));
  }
}

/** The trimmed value, or null when unset; set but empty is an error. */
export function optional(env: Env, name: string): string | null {
  const value = env[name];
  if (value === undefined) return null;
  const trimmed = value.trim();
  if (trimmed === "") throw new SettingError("V002", name, `${name} is set but empty`);
  return trimmed;
}

/** A port from 1 to 65535; `null` when unset. */
export function portOf(env: Env, name: string): number | null {
  const text = optional(env, name);
  if (text === null) return null;
  const port = /^\d{1,5}$/.test(text) ? Number(text) : Number.NaN;
  if (!(port >= 1 && port <= 65535)) {
    throw new SettingError("V002", name, `${name} is not a port number from 1 to 65535`);
  }
  return port;
}

export function storePathOf(env: Env): string {
  const path = optional(env, SHARED_SETTINGS.store);
  if (path === null) {
    throw new SettingError("V001", SHARED_SETTINGS.store, `${SHARED_SETTINGS.store} is not set`);
  }
  return path;
}

export function timeZoneOf(env: Env): string {
  const name = SHARED_SETTINGS.timeZone;
  const timeZone = optional(env, name) ?? "UTC";
  if (!isTimeZone(timeZone))
    throw new SettingError("V004", name, `${name} names no known time zone`);
  return timeZone;
}
