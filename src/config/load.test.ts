import { describe, expect, test } from "bun:test";
import { inspect } from "node:util";
import { CATALOGUE } from "../errors/catalogue";
import { type Env, loadConfig, type ReadTextFile } from "./load";

const TOKEN = "test-token-marker-0000";
const ZERO = "0".repeat(32);

function validFile(): Record<string, unknown> {
  return {
    zoneTag: ZERO,
    accountTag: "a".repeat(32),
    sites: [
      { hostname: "example.com", browserAnalyticsTag: "b".repeat(32) },
      { hostname: "www.example.com" },
    ],
    watchedPaths: [
      { site: "example.com", path: "/feed.xml", label: "Feed" },
      { site: "www.example.com", path: "/blog/*", label: "Blog" },
    ],
    listen: { address: "127.0.0.1", port: 8787 },
    allowedHosts: ["vigia.example.com"],
  };
}

function setup(file: unknown, extraEnv: Env = {}) {
  const files = new Map<string, string>([
    ["/fake/config.json", typeof file === "string" ? file : JSON.stringify(file)],
    ["/fake/token", `${TOKEN}\n`],
    ["/fake/empty", "  \n"],
    ["/fake/spaced", `${TOKEN} ${TOKEN}`],
  ]);
  const reads: string[] = [];
  const read: ReadTextFile = (path) => {
    reads.push(path);
    const content = files.get(path);
    if (content === undefined) throw new Error(`missing ${path}`);
    return content;
  };
  const env: Env = {
    VIGIA_CONFIG: "/fake/config.json",
    VIGIA_CF_TOKEN: TOKEN,
    VIGIA_DATA: "/fake/data",
    ...extraEnv,
  };
  return { env, read, reads };
}

const LINE = /^(V\d{3}) (.*)\. Why: .+\. Fix: .+\.$/s;

function rawErrorsOf(file: unknown, extraEnv: Env = {}): readonly string[] {
  const { env, read } = setup(file, extraEnv);
  const result = loadConfig(env, read);
  if (result.ok) throw new Error("expected errors");
  return result.errors;
}

/** The `<what>` of each error line (R211): what the older tests compare. */
function errorsOf(file: unknown, extraEnv: Env = {}): readonly string[] {
  return rawErrorsOf(file, extraEnv).map((line) => LINE.exec(line)?.[2] ?? `not R211: ${line}`);
}

function codesOf(file: unknown, extraEnv: Env = {}): readonly string[] {
  return rawErrorsOf(file, extraEnv).map((line) => LINE.exec(line)?.[1] ?? "none");
}

function changed(
  set: Record<string, unknown>,
  omit: readonly string[] = [],
): Record<string, unknown> {
  const file = { ...validFile(), ...set };
  for (const key of omit) Reflect.deleteProperty(file, key);
  return file;
}

describe("loadConfig", () => {
  test("R1: reads every setting from the environment and the files it names", () => {
    const { env, read, reads } = setup(validFile());
    const result = loadConfig(env, read);
    expect(result.ok).toBe(true);
    expect(reads).toEqual(["/fake/config.json"]);
    if (!result.ok) return;
    expect(result.config.dataDir).toBe("/fake/data");
    expect(result.config.token.reveal()).toBe(TOKEN);
    expect(result.config.sites).toEqual([
      { hostname: "example.com", browserAnalyticsTag: "b".repeat(32) },
      { hostname: "www.example.com" },
    ]);
  });

  test("R1: reads the token from the file named by VIGIA_CF_TOKEN_FILE", () => {
    const { read, reads } = setup(validFile());
    const result = loadConfig(
      { VIGIA_CONFIG: "/fake/config.json", VIGIA_CF_TOKEN_FILE: "/fake/token", VIGIA_DATA: "d" },
      read,
    );
    expect(result.ok).toBe(true);
    expect(reads).toEqual(["/fake/config.json", "/fake/token"]);
    if (result.ok) expect(result.config.token.reveal()).toBe(TOKEN);
  });

  test("R1: nothing is read when the environment is empty", () => {
    const { read, reads } = setup(validFile());
    const result = loadConfig({}, read);
    expect(result.ok).toBe(false);
    expect(reads).toEqual([]);
  });

  test("R2: names each missing setting and collects all errors", () => {
    const { read } = setup(validFile());
    const result = loadConfig({}, read);
    if (result.ok) throw new Error("expected errors");
    expect(result.errors).toHaveLength(3);
    expect(result.errors.join("\n")).toContain("VIGIA_CONFIG");
    expect(result.errors.join("\n")).toContain("VIGIA_CF_TOKEN");
    expect(result.errors.join("\n")).toContain("VIGIA_DATA");
  });

  test("R204: a settings error is one catalogued line, with one code per fix", () => {
    const [line] = rawErrorsOf(validFile(), { VIGIA_DATA: " " });
    expect(line).toBe(
      `V002 VIGIA_DATA: must not be empty. Why: ${CATALOGUE.V002.cause}. Fix: ${CATALOGUE.V002.fix}.`,
    );
    const bad = { sites: [{ hostname: "A.example.com" }, { hostname: "b_.example.com" }] };
    expect(codesOf(changed(bad))).toEqual(["V008", "V008"]);
    expect(codesOf(validFile(), { VIGIA_CF_TOKEN_FILE: "/fake/token" })).toEqual(["V020"]);
    expect(codesOf(validFile(), { VIGIA_CF_TOKEN: undefined })).toEqual(["V021"]);
    expect(
      codesOf(validFile(), { VIGIA_CF_TOKEN: undefined, VIGIA_CF_TOKEN_FILE: "/fake/nope" }),
    ).toEqual(["V023"]);
    expect(codesOf(validFile(), { VIGIA_CONFIG: "/fake/nope" })).toEqual(["V003"]);
    expect(
      codesOf(validFile(), { VIGIA_CF_TOKEN: undefined, VIGIA_CF_TOKEN_FILE: "/fake/empty" }),
    ).toEqual(["V024"]);
    expect(codesOf(validFile(), { VIGIA_CF_TOKEN: " " })).toEqual(["V002"]);
    expect(codesOf("[]")).toEqual(["V004"]);
    expect(codesOf(changed({}, ["zoneTag"]))).toEqual(["V006"]);
  });

  test("R212: an error line holds neither a token nor a setting value", () => {
    const value = "VALUE-MARKER-xyz";
    const lines = rawErrorsOf(
      changed({
        zoneTag: value,
        listen: { address: value, port: value },
        sites: [{ hostname: value }],
      }),
      { VIGIA_CF_TOKEN: `${TOKEN} x` },
    ).join(" ");
    expect(lines).not.toContain(value);
    expect(lines).not.toContain(TOKEN);
  });

  test("R2: rejects empty settings and setting both token variables", () => {
    expect(errorsOf(validFile(), { VIGIA_DATA: " " })).toEqual(["VIGIA_DATA: must not be empty"]);
    expect(errorsOf(validFile(), { VIGIA_CF_TOKEN: "" })).toEqual([
      "VIGIA_CF_TOKEN: must not be empty",
    ]);
    expect(errorsOf(validFile(), { VIGIA_CF_TOKEN_FILE: "/fake/token" })).toEqual([
      "VIGIA_CF_TOKEN, VIGIA_CF_TOKEN_FILE: set only one of them",
    ]);
  });

  test("R2: rejects a token file that is unreadable, empty or holds whitespace inside", () => {
    const viaFile = (path: string) => ({ VIGIA_CF_TOKEN: undefined, VIGIA_CF_TOKEN_FILE: path });
    expect(errorsOf(validFile(), viaFile("/fake/nope"))).toEqual([
      "VIGIA_CF_TOKEN_FILE: file cannot be read",
    ]);
    expect(errorsOf(validFile(), viaFile("/fake/empty"))).toEqual([
      "VIGIA_CF_TOKEN_FILE: must not be empty",
    ]);
    expect(errorsOf(validFile(), viaFile("/fake/spaced"))).toEqual([
      "VIGIA_CF_TOKEN_FILE: must be printable ASCII without whitespace",
    ]);
  });

  test("R2: an unreadable or malformed config file is reported without its content", () => {
    expect(errorsOf(`{ not json ${TOKEN}`)).toEqual(["VIGIA_CONFIG: file is not valid JSON"]);
    expect(errorsOf("[]")).toEqual(["VIGIA_CONFIG: file content must be a JSON object"]);
    expect(errorsOf(validFile(), { VIGIA_CONFIG: "/fake/nope" })).toEqual([
      "VIGIA_CONFIG: file cannot be read",
    ]);
  });

  test("R2: validates tags, naming the key path and not the value", () => {
    const bad = "NOT-A-TAG-marker";
    const errors = errorsOf(
      changed({ zoneTag: bad, sites: [{ hostname: "example.com", browserAnalyticsTag: bad }] }, [
        "accountTag",
      ]),
    );
    expect(errors).toEqual([
      "zoneTag: must be 32 lowercase hexadecimal characters",
      "accountTag: is required",
      "sites[0].browserAnalyticsTag: must be 32 lowercase hexadecimal characters",
    ]);
    expect(errors.join("\n")).not.toContain(bad);
  });

  test("R2: validates sites: required, hostnames, duplicates, unknown keys", () => {
    expect(errorsOf(changed({}, ["sites"]))).toEqual(["sites: is required"]);
    expect(errorsOf(changed({ sites: [] }))).toEqual(["sites: must be a non-empty list"]);
    const sites = [
      { hostname: "example.com" },
      { hostname: "Bad_Host.example.com" },
      { hostname: "example.com", extra: 1 },
      "text",
    ];
    expect(errorsOf(changed({ sites }))).toEqual([
      "sites[1].hostname: must be a lowercase DNS host name",
      "sites[2].extra: unknown key",
      "sites[2].hostname: duplicate of an earlier site",
      "sites[3]: must be an object",
    ]);
  });

  const watched = (i: number) => ({ site: "example.com", path: `/p${i}`, label: `P${i}` });

  test("R2: more than 20 watched paths is invalid, 20 is valid", () => {
    const entries = (count: number) => Array.from({ length: count }, (_, i) => watched(i));
    expect(errorsOf(changed({ watchedPaths: entries(21) }))).toEqual([
      "watchedPaths: must have at most 20 entries",
    ]);
    const { env, read } = setup(changed({ watchedPaths: entries(20) }));
    expect(loadConfig(env, read).ok).toBe(true);
  });

  test("R2: validates the site, path and label of a watched path without printing values", () => {
    const bad = [
      { site: "unknown.example.com", path: "/a", label: "A" },
      { site: "example.com", path: "no-slash", label: "A" },
      { site: "example.com", path: `/${"a".repeat(512)}`, label: "A" },
      { site: "example.com", path: "/a*b", label: "A" },
      { site: "example.com", path: "/a**", label: "A" },
      { site: "example.com", path: "/a", label: "" },
      { site: "example.com", path: "/a", label: "x".repeat(101) },
      { site: "example.com", path: "/a", label: 5 },
      { site: "example.com", path: 5, label: "A" },
      { site: 5, path: "/a", label: "A" },
      { site: "example.com", path: "/a" },
      { site: "example.com", path: "/a", label: "A", extra: 1 },
      "/a",
    ];
    const errors = errorsOf(changed({ watchedPaths: bad }));
    expect(errors.join(" ")).not.toContain("a".repeat(100));
    expect(errors).toEqual([
      "watchedPaths[0].site: must be the host name of a configured site",
      'watchedPaths[1].path: must be a string starting with "/"',
      "watchedPaths[2].path: must be at most 512 characters",
      'watchedPaths[3].path: "*" is allowed only as the last character',
      'watchedPaths[4].path: "*" is allowed only as the last character',
      "watchedPaths[5].label: must be a non-empty string of at most 100 characters",
      "watchedPaths[6].label: must be a non-empty string of at most 100 characters",
      "watchedPaths[7].label: must be a non-empty string of at most 100 characters",
      'watchedPaths[8].path: must be a string starting with "/"',
      "watchedPaths[9].site: must be the host name of a configured site",
      "watchedPaths[10].label: is required",
      "watchedPaths[11].extra: unknown key",
      "watchedPaths[12]: must be an object",
    ]);
  });

  test("R2: a watched path with a query, a fragment or a control character is invalid", () => {
    const bad = ["/a?x=1", "/a#top", "/a\nb"].map((path) => ({
      site: "example.com",
      path,
      label: "A",
    }));
    expect(errorsOf(changed({ watchedPaths: bad }))).toEqual([
      'watchedPaths[0].path: must not hold "?", "#" or control characters',
      'watchedPaths[1].path: must not hold "?", "#" or control characters',
      'watchedPaths[2].path: must not hold "?", "#" or control characters',
    ]);
  });

  test("R2: the same site and path twice is invalid; the same path on another site is not", () => {
    const one = { site: "example.com", path: "/feed.xml", label: "Feed" };
    expect(errorsOf(changed({ watchedPaths: [one, { ...one, label: "Again" }] }))).toEqual([
      "watchedPaths[1]: duplicate of an earlier entry",
    ]);
    const { env, read } = setup(
      changed({ watchedPaths: [one, { ...one, site: "www.example.com" }] }),
    );
    expect(loadConfig(env, read).ok).toBe(true);
  });

  test("R2: a watched path may be exact or end in a star", () => {
    const { env, read } = setup(changed({}));
    const result = loadConfig(env, read);
    expect(result.ok && result.config.watchedPaths.map((w) => w.path)).toEqual([
      "/feed.xml",
      "/blog/*",
    ]);
  });

  test("R2: watched paths are optional and default to none", () => {
    const { env, read } = setup(changed({}, ["watchedPaths"]));
    const result = loadConfig(env, read);
    expect(result.ok && result.config.watchedPaths).toEqual([]);
  });

  test("R2: validates listen address and port", () => {
    for (const port of [0, 65536, 1.5, "80"]) {
      expect(errorsOf(changed({ listen: { address: "::1", port } }))).toEqual([
        "listen.port: must be an integer from 1 to 65535",
      ]);
    }
    expect(errorsOf(changed({ listen: { address: "localhost", port: 1 } }))).toEqual([
      "listen.address: must be an IP address",
    ]);
    expect(errorsOf(changed({ listen: {} }))).toEqual([
      "listen.address: is required",
      "listen.port: is required",
    ]);
  });

  test("R49: listen defaults to the loopback address and port 8787", () => {
    const { env, read } = setup(changed({}, ["listen"]));
    const result = loadConfig(env, read);
    if (!result.ok) throw new Error("expected a config");
    expect(result.config.listen).toEqual({ address: "127.0.0.1", port: 8787 });
  });

  test("R50: allowedHosts accepts IP literals, so ::1 can be listed", () => {
    const { env, read } = setup(
      changed({ allowedHosts: ["::1", "127.0.0.1", "vigia.example.com"] }),
    );
    const result = loadConfig(env, read);
    if (!result.ok) throw new Error("expected a config");
    expect(result.config.allowedHosts).toEqual(["::1", "127.0.0.1", "vigia.example.com"]);
    expect(errorsOf(changed({ allowedHosts: ["[::1]"] }))).toEqual([
      "allowedHosts[0]: must be a lowercase DNS host name or an IP address",
    ]);
  });

  test("R50: allowedHosts defaults to the loopback names", () => {
    const { env, read } = setup(changed({}, ["allowedHosts"]));
    const result = loadConfig(env, read);
    if (!result.ok) throw new Error("expected a config");
    expect(result.config.allowedHosts).toEqual(["localhost", "127.0.0.1", "::1"]);
  });

  test("R2: validates allowed hosts and unknown top-level keys", () => {
    expect(errorsOf(changed({ allowedHosts: [] }))).toEqual([
      "allowedHosts: must be a non-empty list",
    ]);
    const hosts = ["ok.example.com", "Upper.example.com"];
    expect(errorsOf(changed({ allowedHosts: hosts }))).toEqual([
      "allowedHosts[1]: must be a lowercase DNS host name or an IP address",
    ]);
    expect(errorsOf(changed({ surprise: true }))).toEqual(["surprise: unknown key"]);
  });

  test("R24: the token stays out of string, JSON and inspect output", () => {
    const { env, read } = setup(validFile());
    const result = loadConfig(env, read);
    if (!result.ok) throw new Error("expected a config");
    const shown = [
      String(result.config.token),
      JSON.stringify(result.config),
      inspect(result.config, { depth: 5 }),
    ].join("\n");
    expect(shown).not.toContain(TOKEN);
    expect(shown).toContain("[redacted]");
  });

  test("R2: errors never contain the token, even when other settings are invalid", () => {
    const errors = errorsOf(changed({ zoneTag: TOKEN }));
    expect(errors.join("\n")).not.toContain(TOKEN);
  });
});
