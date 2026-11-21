import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

const MAIN = join(import.meta.dir, "main.ts");
const EXAMPLE_CONFIG = join(import.meta.dir, "..", "config.example.json");
const TOKEN_MARKER = "token-marker-do-not-print-0000";
const VALUE_MARKER = "value-marker-do-not-print-0000";

let dir = "";
let configPath = "";
let tokenPath = "";

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "vigia-test-"));
  configPath = join(dir, "config.json");
  tokenPath = join(dir, "token");
  await writeFile(configPath, await readFile(EXAMPLE_CONFIG, "utf8"));
  await writeFile(tokenPath, `${TOKEN_MARKER}\n`);
});

afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

function baseEnv(): Record<string, string> {
  const env: Record<string, string> = {};
  for (const key of ["PATH", "SystemRoot", "TEMP", "TMP"]) {
    const value = process.env[key];
    if (value !== undefined) env[key] = value;
  }
  return env;
}

function validSettings(): Record<string, string> {
  return {
    VIGIA_CONFIG: configPath,
    VIGIA_CF_TOKEN: TOKEN_MARKER,
    VIGIA_DATA: join(dir, "data"),
  };
}

async function run(settings: Record<string, string>) {
  const proc = Bun.spawn([process.execPath, MAIN], {
    env: { ...baseEnv(), ...settings },
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, code] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ]);
  return { stdout, stderr, code };
}

function expectNoMarkers(out: { stdout: string; stderr: string }): void {
  for (const marker of [TOKEN_MARKER, VALUE_MARKER]) {
    expect(out.stdout).not.toContain(marker);
    expect(out.stderr).not.toContain(marker);
  }
}

describe("entry point", () => {
  test("R1: starts with settings given only through the environment", async () => {
    const out = await run(validSettings());
    expect(out.code).toBe(0);
    expect(out.stdout).toContain("configuration is valid");
    expectNoMarkers(out);
  });

  test("R1: accepts the token from the file named by VIGIA_CF_TOKEN_FILE", async () => {
    const { VIGIA_CF_TOKEN: _direct, ...rest } = validSettings();
    const out = await run({ ...rest, VIGIA_CF_TOKEN_FILE: tokenPath });
    expect(out.code).toBe(0);
    expectNoMarkers(out);
  });

  for (const name of ["VIGIA_CONFIG", "VIGIA_CF_TOKEN", "VIGIA_DATA"]) {
    test(`R2: exits non-zero and names ${name} when it is missing`, async () => {
      const settings = validSettings();
      Reflect.deleteProperty(settings, name);
      const out = await run(settings);
      expect(out.code).not.toBe(0);
      expect(out.stderr).toContain(name);
      expectNoMarkers(out);
    });
  }

  test("R2: both token variables set is an error that does not print the token", async () => {
    const out = await run({ ...validSettings(), VIGIA_CF_TOKEN_FILE: tokenPath });
    expect(out.code).not.toBe(0);
    expect(out.stderr).toContain("VIGIA_CF_TOKEN_FILE");
    expectNoMarkers(out);
  });

  test("R2: a token file that is not a valid token names the setting, not the content", async () => {
    const badToken = join(dir, "bad-token");
    await writeFile(badToken, `${TOKEN_MARKER} ${VALUE_MARKER}`);
    const { VIGIA_CF_TOKEN: _direct, ...rest } = validSettings();
    const out = await run({ ...rest, VIGIA_CF_TOKEN_FILE: badToken });
    expect(out.code).not.toBe(0);
    expect(out.stderr).toContain("VIGIA_CF_TOKEN_FILE");
    expectNoMarkers(out);
  });

  test("R2: an invalid config value names the key, not the value", async () => {
    const bad = join(dir, "bad-config.json");
    const file = JSON.parse(await readFile(EXAMPLE_CONFIG, "utf8")) as Record<string, unknown>;
    file.zoneTag = VALUE_MARKER;
    file.sites = [{ hostname: `${VALUE_MARKER}_invalid` }];
    await writeFile(bad, JSON.stringify(file));
    const out = await run({ ...validSettings(), VIGIA_CONFIG: bad });
    expect(out.code).not.toBe(0);
    expect(out.stderr).toContain("zoneTag");
    expect(out.stderr).toContain("sites[0].hostname");
    expectNoMarkers(out);
  });

  test("R2: a config file that is not JSON is reported without its content", async () => {
    const bad = join(dir, "broken.json");
    await writeFile(bad, `{ ${VALUE_MARKER} ${TOKEN_MARKER}`);
    const out = await run({ ...validSettings(), VIGIA_CONFIG: bad });
    expect(out.code).not.toBe(0);
    expect(out.stderr).toContain("VIGIA_CONFIG");
    expectNoMarkers(out);
  });

  test("R2: a config path that does not exist names the setting, not the path", async () => {
    const missing = join(dir, `${VALUE_MARKER}.json`);
    const out = await run({ ...validSettings(), VIGIA_CONFIG: missing });
    expect(out.code).not.toBe(0);
    expect(out.stderr).toContain("VIGIA_CONFIG");
    expectNoMarkers(out);
  });
});
