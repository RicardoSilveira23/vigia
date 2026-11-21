import { readFileSync } from "node:fs";
import { type LoadResult, loadConfig } from "./load";

export type { Config, Env, LoadResult, ReadTextFile, SiteConfig, WatchedPath } from "./load";
export { loadConfig } from "./load";
export { Secret } from "./secret";

export function loadConfigFromEnvironment(): LoadResult {
  return loadConfig(process.env, (path) => readFileSync(path, "utf8"));
}
