import { Database } from "bun:sqlite";
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type AppDeps, startApp } from "./app";
import { FakeClock } from "./collection/fakes";
import { STORE_FILE } from "./collection/store";
import { errorLine } from "./errors/catalogue";

let dir = "";
let port = 0;

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "vigia-app-"));
  // A free port, found by binding port 0; never the default one.
  const probe = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: () => new Response("") });
  port = probe.port as number;
  await probe.stop(true);
  const file = {
    zoneTag: "0".repeat(32),
    accountTag: "a".repeat(32),
    sites: [{ hostname: "example.com" }],
    listen: { address: "127.0.0.1", port },
    allowedHosts: ["vigia.example.com"],
  };
  await writeFile(join(dir, "config.json"), JSON.stringify(file));
});

afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

function deps(lines: string[], data: string): AppDeps {
  return {
    env: {
      VIGIA_CONFIG: join(dir, "config.json"),
      VIGIA_CF_TOKEN: "token-marker-do-not-print-0000",
      VIGIA_DATA: join(dir, data),
    },
    readTextFile: (path) => readFileSync(path, "utf8"),
    fetch: () => Promise.reject(new Error("no network in tests")),
    clock: new FakeClock(),
    log: (line) => lines.push(line),
  };
}

describe("web server in the process", () => {
  test("R49: startApp serves the configured address, answers listed hosts, and stops cleanly", async () => {
    const lines: string[] = [];
    const result = startApp(deps(lines, "data-one"));
    if (!result.ok) throw new Error(result.errors.join());
    try {
      expect(lines).toContain(`listening on 127.0.0.1:${port}`);
      expect(lines.join(" ")).not.toContain("token-marker");
      const ok = await fetch(`http://127.0.0.1:${port}/status`, {
        headers: { host: "vigia.example.com" },
      });
      expect(ok.status).toBe(200);
      expect(await ok.text()).toContain("<title>Collection status - Vigia</title>");
      const refused = await fetch(`http://127.0.0.1:${port}/status`);
      expect(refused.status).toBe(421);
      const post = await fetch(`http://127.0.0.1:${port}/status`, {
        method: "POST",
        headers: { host: "vigia.example.com" },
      });
      expect(post.status).toBe(405);
    } finally {
      await result.stop();
    }
    await expect(fetch(`http://127.0.0.1:${port}/status`)).rejects.toThrow();
  });

  test("R49: a port that cannot be bound is a start error that names the setting", async () => {
    const first = startApp(deps([], "data-two"));
    if (!first.ok) throw new Error(first.errors.join());
    try {
      const second = startApp(deps([], "data-three"));
      expect(second).toEqual({
        ok: false,
        errors: [errorLine("V040", "listen: the address cannot be bound")],
      });
    } finally {
      await first.stop();
    }
  });
});

const WHAT = {
  V100: "the data store file is not a SQLite database",
  V101: "the data store is newer than this program",
  V102: "the data store cannot be opened",
} as const;

describe("store opening errors", () => {
  test("R204: a file that is not SQLite, a newer store and an unopenable folder each get their code", () => {
    const cases: [string, "V100" | "V101" | "V102", (folder: string) => void][] = [
      ["junk", "V100", (f) => writeFileSync(join(f, STORE_FILE), "not a database".repeat(40))],
      [
        "newer",
        "V101",
        (f) => {
          const db = new Database(join(f, STORE_FILE), { create: true });
          db.exec("CREATE TABLE later (x INTEGER); PRAGMA user_version = 999;");
          db.close();
        },
      ],
      // A file where the data folder should be: the store cannot be created in it.
      ["blocked", "V102", (f) => writeFileSync(join(f, "..", "blocked-file"), "x")],
    ];
    for (const [name, code, prepare] of cases) {
      const folder = join(dir, `store-${name}`);
      mkdirSync(folder, { recursive: true });
      prepare(folder);
      const data = name === "blocked" ? join("blocked-file", "data") : `store-${name}`;
      const result = startApp(deps([], data));
      expect(result.ok).toBe(false);
      if (result.ok) continue;
      expect(result.errors).toHaveLength(1);
      // R211: the line starts with the code and has the catalogued cause and fix; R212: no path.
      expect(result.errors[0]).toStartWith(`${code} VIGIA_DATA: `);
      expect(result.errors[0]).toContain(". Why: ");
      expect(result.errors[0]).toContain(". Fix: ");
      expect(result.errors[0]).toBe(errorLine(code, `VIGIA_DATA: ${WHAT[code]}`));
    }
  });

  test("R212: a store opening error holds no path", () => {
    const folder = join(dir, "store-path");
    mkdirSync(folder, { recursive: true });
    writeFileSync(join(folder, STORE_FILE), "not a database".repeat(40));
    const result = startApp(deps([], "store-path"));
    expect(result.ok ? "" : result.errors.join()).not.toContain(dir);
  });

  test("R211: the newer-store line says to run the newer version or restore a backup", () => {
    expect(errorLine("V101", "x")).toContain("Run the newer version");
    expect(errorLine("V101", "x")).toContain("restore a backup");
  });
});
