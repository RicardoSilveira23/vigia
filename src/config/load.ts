import { isIP } from "node:net";
import { type ErrorCode, errorLine } from "../errors/catalogue";
import { MAX_LABEL_LENGTH, MAX_PATH_LENGTH, MAX_WATCHED_PATHS } from "./limits";
import { Secret } from "./secret";

export type Env = Readonly<Record<string, string | undefined>>;
export type ReadTextFile = (path: string) => string;

export interface SiteConfig {
  readonly hostname: string;
  readonly browserAnalyticsTag?: string;
}

/**
 * A path whose daily request counts are kept (R9). A `path` ending in `*` matches every path that
 * starts with the part before it; any other path matches exactly.
 */
export interface WatchedPath {
  readonly site: string;
  readonly path: string;
  readonly label: string;
}

export interface Config {
  readonly zoneTag: string;
  readonly accountTag: string;
  readonly sites: readonly SiteConfig[];
  readonly watchedPaths: readonly WatchedPath[];
  readonly listen: { readonly address: string; readonly port: number };
  readonly allowedHosts: readonly string[];
  readonly token: Secret;
  readonly dataDir: string;
}

export type LoadResult =
  | { readonly ok: true; readonly config: Config }
  | { readonly ok: false; readonly errors: readonly string[] };

type FileConfig = Omit<Config, "token" | "dataDir">;

/** R49: without a `listen` setting the server accepts on the loopback address only. */
export const DEFAULT_LISTEN: Config["listen"] = { address: "127.0.0.1", port: 8787 };
/** The Host values accepted when `allowedHosts` is not set (R50). */
export const DEFAULT_ALLOWED_HOSTS: readonly string[] = ["localhost", "127.0.0.1", "::1"];

const HEX32 = /^[0-9a-f]{32}$/;
const DNS_LABEL = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/;
const TOKEN_CHARS = /^[!-~]+$/;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isHostname(value: string): boolean {
  return value.length <= 253 && value.split(".").every((label) => DNS_LABEL.test(label));
}

/** R211: pushes the catalogued line for `code`; `what` never holds a setting's value. */
function fail(errors: string[], code: ErrorCode, what: string): void {
  errors.push(errorLine(code, what));
}

function join(path: string, key: string): string {
  return path === "" ? key : `${path}.${key}`;
}

function checkKeys(
  obj: Record<string, unknown>,
  allowed: readonly string[],
  path: string,
  errors: string[],
): void {
  for (const key of Object.keys(obj)) {
    if (!allowed.includes(key)) fail(errors, "V005", `${join(path, key)}: unknown key`);
  }
}

function readTag(value: unknown, path: string, errors: string[]): string | undefined {
  if (value === undefined) {
    fail(errors, "V006", `${path}: is required`);
    return undefined;
  }
  if (typeof value !== "string" || !HEX32.test(value)) {
    fail(errors, "V007", `${path}: must be 32 lowercase hexadecimal characters`);
    return undefined;
  }
  return value;
}

function readHostname(value: unknown, path: string, errors: string[]): string | undefined {
  if (value === undefined) {
    fail(errors, "V006", `${path}: is required`);
    return undefined;
  }
  if (typeof value !== "string" || !isHostname(value)) {
    fail(errors, "V008", `${path}: must be a lowercase DNS host name`);
    return undefined;
  }
  return value;
}

/** A watched path is a URL path: no query, no fragment, no control character. */
function hasForbiddenPathChar(value: string): boolean {
  for (const char of value) {
    const code = char.codePointAt(0) ?? 0;
    if (char === "?" || char === "#" || code < 0x20 || code === 0x7f) return true;
  }
  return false;
}

function readSites(value: unknown, errors: string[]): SiteConfig[] | undefined {
  if (value === undefined) {
    fail(errors, "V006", "sites: is required");
    return undefined;
  }
  if (!Array.isArray(value) || value.length === 0) {
    fail(errors, "V009", "sites: must be a non-empty list");
    return undefined;
  }
  const before = errors.length;
  const seen = new Set<string>();
  const sites: SiteConfig[] = [];
  for (const [i, item] of (value as unknown[]).entries()) {
    const path = `sites[${i}]`;
    if (!isRecord(item)) {
      fail(errors, "V009", `${path}: must be an object`);
      continue;
    }
    checkKeys(item, ["hostname", "browserAnalyticsTag"], path, errors);
    const hostname = readHostname(item.hostname, `${path}.hostname`, errors);
    if (hostname !== undefined) {
      if (seen.has(hostname))
        fail(errors, "V010", `${path}.hostname: duplicate of an earlier site`);
      seen.add(hostname);
    }
    const tag =
      item.browserAnalyticsTag === undefined
        ? undefined
        : readTag(item.browserAnalyticsTag, `${path}.browserAnalyticsTag`, errors);
    if (hostname !== undefined) {
      sites.push(tag === undefined ? { hostname } : { hostname, browserAnalyticsTag: tag });
    }
  }
  return errors.length === before ? sites : undefined;
}

function readWatchedPath(
  item: Record<string, unknown>,
  path: string,
  sites: readonly SiteConfig[] | undefined,
  errors: string[],
): WatchedPath | undefined {
  const before = errors.length;
  checkKeys(item, ["site", "path", "label"], path, errors);
  const { site, path: urlPath, label } = item;
  if (site === undefined) {
    fail(errors, "V006", `${path}.site: is required`);
  } else if (typeof site !== "string") {
    fail(errors, "V011", `${path}.site: must be the host name of a configured site`);
  } else if (sites !== undefined && !sites.some((s) => s.hostname === site)) {
    fail(errors, "V011", `${path}.site: must be the host name of a configured site`);
  }
  if (urlPath === undefined) {
    fail(errors, "V006", `${path}.path: is required`);
  } else if (typeof urlPath !== "string" || !urlPath.startsWith("/")) {
    fail(errors, "V012", `${path}.path: must be a string starting with "/"`);
  } else if (urlPath.length > MAX_PATH_LENGTH) {
    fail(errors, "V012", `${path}.path: must be at most ${MAX_PATH_LENGTH} characters`);
  } else if (hasForbiddenPathChar(urlPath)) {
    fail(errors, "V012", `${path}.path: must not hold "?", "#" or control characters`);
  } else if (urlPath.slice(0, -1).includes("*")) {
    fail(errors, "V012", `${path}.path: "*" is allowed only as the last character`);
  }
  if (label === undefined) {
    fail(errors, "V006", `${path}.label: is required`);
  } else if (typeof label !== "string" || label.trim() === "" || label.length > MAX_LABEL_LENGTH) {
    fail(
      errors,
      "V013",
      `${path}.label: must be a non-empty string of at most ${MAX_LABEL_LENGTH} characters`,
    );
  }
  if (errors.length !== before) return undefined;
  return { site: site as string, path: urlPath as string, label: label as string };
}

function readWatchedPaths(
  value: unknown,
  sites: readonly SiteConfig[] | undefined,
  errors: string[],
): WatchedPath[] | undefined {
  if (value === undefined) return [];
  if (!Array.isArray(value)) {
    fail(errors, "V009", "watchedPaths: must be a list");
    return undefined;
  }
  const before = errors.length;
  if (value.length > MAX_WATCHED_PATHS) {
    fail(errors, "V014", `watchedPaths: must have at most ${MAX_WATCHED_PATHS} entries`);
  }
  const seen = new Set<string>();
  const watched: WatchedPath[] = [];
  for (const [i, item] of (value as unknown[]).entries()) {
    const path = `watchedPaths[${i}]`;
    if (!isRecord(item)) {
      fail(errors, "V009", `${path}: must be an object`);
      continue;
    }
    const read = readWatchedPath(item, path, sites, errors);
    if (read === undefined) continue;
    const key = JSON.stringify([read.site, read.path]);
    if (seen.has(key)) fail(errors, "V010", `${path}: duplicate of an earlier entry`);
    seen.add(key);
    watched.push(read);
  }
  return errors.length === before ? watched : undefined;
}

function readListen(value: unknown, errors: string[]): FileConfig["listen"] | undefined {
  if (value === undefined) return { ...DEFAULT_LISTEN };
  if (!isRecord(value)) {
    fail(errors, "V009", "listen: must be an object");
    return undefined;
  }
  const before = errors.length;
  checkKeys(value, ["address", "port"], "listen", errors);
  const { address, port } = value;
  if (address === undefined) {
    fail(errors, "V006", "listen.address: is required");
  } else if (typeof address !== "string" || isIP(address) === 0) {
    fail(errors, "V015", "listen.address: must be an IP address");
  }
  if (port === undefined) {
    fail(errors, "V006", "listen.port: is required");
  } else if (typeof port !== "number" || !Number.isInteger(port) || port < 1 || port > 65535) {
    fail(errors, "V016", "listen.port: must be an integer from 1 to 65535");
  }
  if (errors.length !== before || typeof address !== "string" || typeof port !== "number") {
    return undefined;
  }
  return { address, port };
}

function readAllowedHosts(value: unknown, errors: string[]): string[] | undefined {
  if (value === undefined) return [...DEFAULT_ALLOWED_HOSTS];
  if (!Array.isArray(value) || value.length === 0) {
    fail(errors, "V009", "allowedHosts: must be a non-empty list");
    return undefined;
  }
  const before = errors.length;
  const hosts: string[] = [];
  for (const [i, item] of (value as unknown[]).entries()) {
    if (typeof item !== "string" || !(isHostname(item) || isIP(item) !== 0)) {
      fail(
        errors,
        "V017",
        `allowedHosts[${i}]: must be a lowercase DNS host name or an IP address`,
      );
    } else {
      hosts.push(item);
    }
  }
  return errors.length === before ? hosts : undefined;
}

function validateFile(raw: unknown, errors: string[]): FileConfig | undefined {
  if (!isRecord(raw)) {
    fail(errors, "V004", "VIGIA_CONFIG: file content must be a JSON object");
    return undefined;
  }
  const before = errors.length;
  checkKeys(
    raw,
    ["zoneTag", "accountTag", "sites", "watchedPaths", "listen", "allowedHosts"],
    "",
    errors,
  );
  const zoneTag = readTag(raw.zoneTag, "zoneTag", errors);
  const accountTag = readTag(raw.accountTag, "accountTag", errors);
  const sites = readSites(raw.sites, errors);
  const watchedPaths = readWatchedPaths(raw.watchedPaths, sites, errors);
  const listen = readListen(raw.listen, errors);
  const allowedHosts = readAllowedHosts(raw.allowedHosts, errors);
  if (
    errors.length !== before ||
    zoneTag === undefined ||
    accountTag === undefined ||
    sites === undefined ||
    watchedPaths === undefined ||
    listen === undefined ||
    allowedHosts === undefined
  ) {
    return undefined;
  }
  return { zoneTag, accountTag, sites, watchedPaths, listen, allowedHosts };
}

function readConfigFile(
  env: Env,
  readTextFile: ReadTextFile,
  errors: string[],
): FileConfig | undefined {
  const path = env.VIGIA_CONFIG;
  if (path === undefined) {
    fail(errors, "V001", "VIGIA_CONFIG: is required");
    return undefined;
  }
  if (path.trim() === "") {
    fail(errors, "V002", "VIGIA_CONFIG: must not be empty");
    return undefined;
  }
  let text: string;
  try {
    text = readTextFile(path);
  } catch {
    fail(errors, "V003", "VIGIA_CONFIG: file cannot be read");
    return undefined;
  }
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    fail(errors, "V004", "VIGIA_CONFIG: file is not valid JSON");
    return undefined;
  }
  return validateFile(raw, errors);
}

function checkToken(
  value: string,
  name: string,
  emptyCode: ErrorCode,
  errors: string[],
): Secret | undefined {
  const token = value.trim();
  if (token === "") {
    fail(errors, emptyCode, `${name}: must not be empty`);
    return undefined;
  }
  if (!TOKEN_CHARS.test(token)) {
    fail(errors, "V022", `${name}: must be printable ASCII without whitespace`);
    return undefined;
  }
  return new Secret(token);
}

function readToken(env: Env, readTextFile: ReadTextFile, errors: string[]): Secret | undefined {
  const direct = env.VIGIA_CF_TOKEN;
  const filePath = env.VIGIA_CF_TOKEN_FILE;
  if (direct !== undefined && filePath !== undefined) {
    fail(errors, "V020", "VIGIA_CF_TOKEN, VIGIA_CF_TOKEN_FILE: set only one of them");
    return undefined;
  }
  if (direct !== undefined) return checkToken(direct, "VIGIA_CF_TOKEN", "V002", errors);
  if (filePath === undefined) {
    fail(errors, "V021", "VIGIA_CF_TOKEN, VIGIA_CF_TOKEN_FILE: one of them is required");
    return undefined;
  }
  if (filePath.trim() === "") {
    fail(errors, "V002", "VIGIA_CF_TOKEN_FILE: must not be empty");
    return undefined;
  }
  let text: string;
  try {
    text = readTextFile(filePath);
  } catch {
    fail(errors, "V023", "VIGIA_CF_TOKEN_FILE: file cannot be read");
    return undefined;
  }
  return checkToken(text, "VIGIA_CF_TOKEN_FILE", "V024", errors);
}

function readDataDir(env: Env, errors: string[]): string | undefined {
  const dir = env.VIGIA_DATA;
  if (dir === undefined) {
    fail(errors, "V001", "VIGIA_DATA: is required");
    return undefined;
  }
  if (dir.trim() === "") {
    fail(errors, "V002", "VIGIA_DATA: must not be empty");
    return undefined;
  }
  return dir;
}

/** Pure: all input comes from `env` and `readTextFile`. Error text never contains a value. */
export function loadConfig(env: Env, readTextFile: ReadTextFile): LoadResult {
  const errors: string[] = [];
  const file = readConfigFile(env, readTextFile, errors);
  const token = readToken(env, readTextFile, errors);
  const dataDir = readDataDir(env, errors);
  if (errors.length > 0 || file === undefined || token === undefined || dataDir === undefined) {
    return { ok: false, errors };
  }
  return { ok: true, config: { ...file, token, dataDir } };
}
